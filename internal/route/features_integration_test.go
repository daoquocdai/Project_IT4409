package route_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/daoquocdai/chat-api/config"
	"github.com/daoquocdai/chat-api/internal/middleware"
	attachmenthandler "github.com/daoquocdai/chat-api/internal/module/attachment/handler"
	attachmentmodel "github.com/daoquocdai/chat-api/internal/module/attachment/model"
	attachmentrepository "github.com/daoquocdai/chat-api/internal/module/attachment/repository"
	callmodule "github.com/daoquocdai/chat-api/internal/module/call"
	e2eehandler "github.com/daoquocdai/chat-api/internal/module/e2ee/handler"
	e2eerepository "github.com/daoquocdai/chat-api/internal/module/e2ee/repository"
	e2eeservice "github.com/daoquocdai/chat-api/internal/module/e2ee/service"
	messagedto "github.com/daoquocdai/chat-api/internal/module/message/dto"
	messagehandler "github.com/daoquocdai/chat-api/internal/module/message/handler"
	messagepublisher "github.com/daoquocdai/chat-api/internal/module/message/publisher"
	messagerepository "github.com/daoquocdai/chat-api/internal/module/message/repository"
	messageservice "github.com/daoquocdai/chat-api/internal/module/message/service"
	threaddto "github.com/daoquocdai/chat-api/internal/module/thread/dto"
	threadhandler "github.com/daoquocdai/chat-api/internal/module/thread/handler"
	"github.com/daoquocdai/chat-api/internal/module/thread/membership"
	threadpublisher "github.com/daoquocdai/chat-api/internal/module/thread/publisher"
	threadrepository "github.com/daoquocdai/chat-api/internal/module/thread/repository"
	threadservice "github.com/daoquocdai/chat-api/internal/module/thread/service"
	userdto "github.com/daoquocdai/chat-api/internal/module/user/dto"
	userhandler "github.com/daoquocdai/chat-api/internal/module/user/handler"
	userrepository "github.com/daoquocdai/chat-api/internal/module/user/repository"
	userservice "github.com/daoquocdai/chat-api/internal/module/user/service"
	"github.com/daoquocdai/chat-api/internal/route"
	"github.com/daoquocdai/chat-api/internal/session"
	"github.com/daoquocdai/chat-api/internal/social"
	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/daoquocdai/chat-api/internal/typing"
	"github.com/daoquocdai/chat-api/internal/wsticket"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

type features struct {
	recoveryAPI
	pool    *pgxpool.Pool
	redis   *redis.Client
	stream  string
	calls   *callmodule.Repository
	limiter *session.LoginLimiter
}

// newFeatures serves the API with the same parts as cmd/main.go. Background
// workers stay off so tests decide when time-based steps happen.
func newFeatures(t *testing.T) features {
	t.Helper()
	if os.Getenv("CHAT_API_INTEGRATION") != "1" {
		t.Skip("set CHAT_API_INTEGRATION=1 to test local PostgreSQL and Redis")
	}
	cfg, err := config.Load("../../config/config.yml")
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.New(t.Context(), cfg.DatabaseURL)
	if err != nil {
		t.Fatal("integration database configuration invalid")
	}
	t.Cleanup(pool.Close)
	connection := pool.Config().ConnConfig
	if connection.Database != "chat_api" || (connection.Host != "localhost" && connection.Host != "127.0.0.1" && connection.Host != "::1") {
		t.Fatal("integration requires the local chat_api project database")
	}
	rdb := redis.NewClient(&redis.Options{Addr: cfg.Redis.Address, Password: cfg.Redis.Password, DB: cfg.Redis.Database})
	t.Cleanup(func() { _ = rdb.Close() })
	stream := cfg.Redis.Stream + ":integration:" + uuid.NewString()
	t.Cleanup(func() {
		ctx, done := context.WithTimeout(context.Background(), 3*time.Second)
		defer done()
		keys := rdb.Scan(ctx, 0, stream+"*", 100).Iterator()
		for keys.Next(ctx) {
			_ = rdb.Del(ctx, keys.Val()).Err()
		}
	})
	owned := []string{}
	t.Cleanup(func() { cleanupRecoveryAccounts(t, pool, &owned) })

	tokens, err := token.NewJWT(cfg.Auth.JWTSecret, cfg.Auth.JWTTTL)
	if err != nil {
		t.Fatal(err)
	}
	users := userservice.New(userrepository.New(pool), tokens)
	messages := messageservice.New(messagerepository.New(pool), users, messagepublisher.NewRedis(rdb, stream), membership.NewRedis(rdb, stream), time.Second)
	threads := threadservice.New(threadrepository.New(pool), users, messages, threadpublisher.NewRedis(rdb, stream), time.Second)
	files, err := attachmenthandler.New(attachmentrepository.New(pool), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	sessions := session.NewHandler(session.Store{Pool: pool}, tokens, false, cfg.Auth.JWTTTL)
	limiter := session.NewLoginLimiter(rdb, stream+":login")
	userHandler := userhandler.New(users)
	userHandler.StartSession, userHandler.Limiter = sessions.Start, limiter
	authenticate := middleware.RequireAuthentication(tokens, sessions.Guard)
	calls := callmodule.NewRepository(pool)
	ice := callmodule.ICE{STUNURLs: []string{"stun:stun.example:3478"}, TURNURLs: []string{"turn:turn.example:3478"}, TURNSecret: "secret"}
	gin.SetMode(gin.TestMode)
	router := route.NewWithCalls(userHandler, threadhandler.New(threads), messagehandler.New(messages),
		wsticket.NewHandler(wsticket.NewService(wsticket.NewRedisRepository(rdb), cfg.WSTicketTTL), cfg.WSPublicURL, time.Second),
		e2eehandler.New(e2eeservice.New(e2eerepository.New(pool), users)), authenticate,
		callmodule.NewHandler(calls, callmodule.NewPublisher(rdb, stream), ice), files)
	router.POST("/auth/logout", sessions.Logout)
	accounts := router.Group("", authenticate)
	accounts.POST("/contacts/:peer/:action", social.Handler{Pool: pool}.Change)
	accounts.POST("/threads/:id/typing", typing.Handler{Pool: pool, Redis: rdb, Channel: typing.Channel(stream)}.Notify)
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)
	return features{
		recoveryAPI: recoveryAPI{t: t, base: server.URL, client: &http.Client{Timeout: 10 * time.Second}, ownedAccounts: &owned},
		pool:        pool, redis: rdb, stream: stream, calls: calls, limiter: limiter,
	}
}

func (f features) account(name string) recoveryAccount {
	f.t.Helper()
	return f.register("it_" + name + "_" + uuid.NewString()[:8])
}

func (f features) direct(a, b recoveryAccount) string {
	f.t.Helper()
	var thread threaddto.ThreadResponse
	f.require(http.MethodPost, "/threads/direct", a.token, threaddto.CreateDirectRequest{PeerID: b.id}, http.StatusCreated, &thread)
	return thread.ID
}

func (f features) group(admin recoveryAccount, members ...recoveryAccount) string {
	f.t.Helper()
	ids := []string{}
	for _, member := range members {
		f.require(http.MethodPost, "/contacts/"+member.id+"/friend", admin.token, nil, http.StatusNoContent, nil)
		f.require(http.MethodPost, "/contacts/"+admin.id+"/accept-friend", member.token, nil, http.StatusNoContent, nil)
		ids = append(ids, member.id)
	}
	var thread threaddto.ThreadResponse
	f.require(http.MethodPost, "/threads/group", admin.token, threaddto.CreateGroupRequest{Name: "Nhóm thử", MemberIDs: ids}, http.StatusCreated, &thread)
	return thread.ID
}

func TestSessionIntegration(t *testing.T) {
	f := newFeatures(t)
	alice := f.account("alice")
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	browser := f
	browser.client = &http.Client{Timeout: 10 * time.Second, Jar: jar}
	browser.require(http.MethodGet, "/threads", "", nil, http.StatusUnauthorized, nil)
	credentials := userdto.LoginRequest{Username: alice.username, AuthCredential: alice.keys.AuthCredential}
	var login userdto.TokenResponse
	browser.require(http.MethodPost, "/auth/login", "", credentials, http.StatusOK, &login)
	browser.require(http.MethodGet, "/threads", "", nil, http.StatusOK, nil)
	browser.require(http.MethodPost, "/auth/ws-ticket", "", nil, http.StatusOK, nil)
	browser.require(http.MethodPost, "/auth/logout", "", nil, http.StatusNoContent, nil)
	browser.require(http.MethodGet, "/threads", "", nil, http.StatusUnauthorized, nil)
	// The copied token is dead as well, while the other login lives on.
	f.require(http.MethodGet, "/threads", login.AccessToken, nil, http.StatusUnauthorized, nil)
	f.require(http.MethodGet, "/threads", alice.token, nil, http.StatusOK, nil)

	store := session.Store{Pool: f.pool}
	old := uuid.NewString()
	if err := store.Revoke(t.Context(), old, time.Now().Add(-2*time.Hour)); err != nil {
		t.Fatal(err)
	}
	var kept bool
	if err := f.pool.QueryRow(t.Context(), `SELECT EXISTS(SELECT FROM revoked_sessions WHERE id=$1::uuid)`, old).Scan(&kept); err != nil || kept {
		t.Fatalf("an expired session is still stored: %v %v", kept, err)
	}
}

func TestLoginLimitIntegration(t *testing.T) {
	f := newFeatures(t)
	alice, bob := f.account("alice"), f.account("bob")
	wrong := userdto.LoginRequest{Username: alice.username, AuthCredential: bob.keys.AuthCredential}
	right := userdto.LoginRequest{Username: alice.username, AuthCredential: alice.keys.AuthCredential}
	for range 9 {
		f.require(http.MethodPost, "/auth/login", "", wrong, http.StatusUnauthorized, nil)
	}
	// A correct password starts the count again.
	f.require(http.MethodPost, "/auth/login", "", right, http.StatusOK, nil)
	for range 10 {
		f.require(http.MethodPost, "/auth/login", "", wrong, http.StatusUnauthorized, nil)
	}
	f.require(http.MethodPost, "/auth/login", "", right, http.StatusTooManyRequests, nil)
	f.require(http.MethodPost, "/auth/login", "", userdto.LoginRequest{Username: bob.username, AuthCredential: bob.keys.AuthCredential}, http.StatusOK, nil)
	if wait, err := f.limiter.Attempt(t.Context(), "192.0.2.9", alice.username); err != nil || wait != 0 {
		t.Fatalf("another address was locked out too: %v %v", wait, err)
	}
	var last time.Duration
	for index := range 101 {
		wait, err := f.limiter.Attempt(t.Context(), "192.0.2.10", "user"+uuid.NewString())
		if err != nil || index < 100 && wait != 0 {
			t.Fatalf("attempt %d: %v %v", index, wait, err)
		}
		last = wait
	}
	if last <= 0 || last > 15*time.Minute {
		t.Fatalf("one address can try any number of accounts: wait = %v", last)
	}
}

func TestGroupRenameAndTypingIntegration(t *testing.T) {
	f := newFeatures(t)
	alice, bob, charlie := f.account("alice"), f.account("bob"), f.account("charlie")
	group := f.group(alice, bob)
	rename := threaddto.RenameGroupRequest{Name: "  Tên mới "}
	f.require(http.MethodPatch, "/threads/"+group+"/group", bob.token, rename, http.StatusForbidden, nil)
	f.require(http.MethodPatch, "/threads/"+group+"/group", charlie.token, rename, http.StatusForbidden, nil)
	f.require(http.MethodPatch, "/threads/"+group+"/group", alice.token, threaddto.RenameGroupRequest{Name: " "}, http.StatusBadRequest, nil)
	var message messagedto.MessageResponse
	f.require(http.MethodPatch, "/threads/"+group+"/group", alice.token, rename, http.StatusOK, &message)
	if message.Kind != "system" || message.Content != alice.username+" đã đổi tên nhóm thành Tên mới" {
		t.Fatalf("system message = %+v", message)
	}
	var threads []threaddto.ThreadResponse
	f.require(http.MethodGet, "/threads", bob.token, nil, http.StatusOK, &threads)
	if len(threads) != 1 || threads[0].Name != "Tên mới" {
		t.Fatalf("member sees %+v", threads)
	}
	direct := f.direct(alice, charlie)
	f.require(http.MethodPatch, "/threads/"+direct+"/group", alice.token, rename, http.StatusBadRequest, nil)

	subscription := f.redis.Subscribe(t.Context(), typing.Channel(f.stream))
	defer subscription.Close()
	if _, err := subscription.Receive(t.Context()); err != nil {
		t.Fatal(err)
	}
	next := func(wait time.Duration) *typing.Event {
		t.Helper()
		select {
		case raw := <-subscription.Channel():
			event, err := typing.Decode(raw.Payload)
			if err != nil {
				t.Fatal(err)
			}
			return &event
		case <-time.After(wait):
			return nil
		}
	}
	before := f.redis.XLen(t.Context(), f.stream).Val()
	f.require(http.MethodPost, "/threads/"+group+"/typing", bob.token, nil, http.StatusNoContent, nil)
	if event := next(2 * time.Second); event == nil || event.ThreadID != group || event.SenderID != bob.id || len(event.RecipientIDs) != 1 || event.RecipientIDs[0] != alice.id {
		t.Fatalf("group typing = %+v", event)
	}
	f.require(http.MethodPost, "/threads/"+group+"/typing", charlie.token, nil, http.StatusNoContent, nil)
	f.require(http.MethodPost, "/contacts/"+alice.id+"/block", charlie.token, nil, http.StatusNoContent, nil)
	f.require(http.MethodPost, "/threads/"+direct+"/typing", alice.token, nil, http.StatusNoContent, nil)
	if event := next(300 * time.Millisecond); event != nil {
		t.Fatalf("an outsider or blocked user was announced: %+v", event)
	}
	if after := f.redis.XLen(t.Context(), f.stream).Val(); after != before {
		t.Fatal("typing was written to the permanent stream")
	}
}

func (f features) upload(thread, token string, data []byte, status int) string {
	f.t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("file", "encrypted.bin")
	if err != nil {
		f.t.Fatal(err)
	}
	_, _ = part.Write(data)
	_ = form.Close()
	request, err := http.NewRequest(http.MethodPost, f.base+"/threads/"+thread+"/attachments", &body)
	if err != nil {
		f.t.Fatal(err)
	}
	request.Header.Set("Content-Type", form.FormDataContentType())
	request.Header.Set("Authorization", "Bearer "+token)
	response, err := f.client.Do(request)
	if err != nil {
		f.t.Fatal(err)
	}
	defer response.Body.Close()
	answer, _ := io.ReadAll(response.Body)
	if response.StatusCode != status {
		f.t.Fatalf("upload = %d %s, want %d", response.StatusCode, answer, status)
	}
	var attachment attachmentmodel.Attachment
	_ = json.Unmarshal(answer, &attachment)
	return attachment.ID
}

func TestAttachmentIntegration(t *testing.T) {
	f := newFeatures(t)
	alice, bob, charlie := f.account("alice"), f.account("bob"), f.account("charlie")
	group := f.group(alice, bob)
	data := bytes.Repeat([]byte("ciphertext"), 1000)
	f.upload(group, charlie.token, data, http.StatusForbidden)
	f.upload(uuid.NewString(), alice.token, data, http.StatusNotFound)
	f.upload(group, alice.token, nil, http.StatusBadRequest)
	f.upload(group, alice.token, make([]byte, attachmentmodel.MaximumFileBytes+1), http.StatusRequestEntityTooLarge)

	id := f.upload(group, alice.token, data, http.StatusCreated)
	content := "/attachments/" + id + "/content"
	// Not readable until it belongs to a message.
	f.require(http.MethodGet, content, bob.token, nil, http.StatusNotFound, nil)
	send := messagedto.SendMessageRequest{MessageID: uuid.NewString(), ContentFormat: "plaintext", Content: "file", AttachmentIDs: []string{id}}
	f.require(http.MethodPost, "/threads/"+group+"/messages", bob.token, send, http.StatusConflict, nil)
	var message messagedto.MessageResponse
	f.require(http.MethodPost, "/threads/"+group+"/messages", alice.token, send, http.StatusCreated, &message)
	f.require(http.MethodPost, "/threads/"+group+"/messages", alice.token, send, http.StatusOK, nil)
	reused := send
	reused.MessageID = uuid.NewString()
	f.require(http.MethodPost, "/threads/"+group+"/messages", alice.token, reused, http.StatusConflict, nil)

	for _, member := range []recoveryAccount{alice, bob} {
		status, got, err := f.request(http.MethodGet, content, member.token, nil)
		if err != nil || status != http.StatusOK || !bytes.Equal(got, data) {
			t.Fatalf("member download = %d, %d bytes, %v", status, len(got), err)
		}
	}
	f.require(http.MethodGet, content, charlie.token, nil, http.StatusForbidden, nil)
	f.require(http.MethodPost, "/contacts/"+charlie.id+"/friend", alice.token, nil, http.StatusNoContent, nil)
	f.require(http.MethodPost, "/contacts/"+alice.id+"/accept-friend", charlie.token, nil, http.StatusNoContent, nil)
	f.require(http.MethodPost, "/threads/"+group+"/members", alice.token, threaddto.AddMemberRequest{UserID: charlie.id}, http.StatusOK, nil)
	f.require(http.MethodGet, content, charlie.token, nil, http.StatusForbidden, nil) // Sent before joining.
	f.require(http.MethodPost, "/messages/"+message.ID+"/recall", alice.token, nil, http.StatusOK, nil)
	f.require(http.MethodGet, content, bob.token, nil, http.StatusNotFound, nil)
}

func TestCallIntegration(t *testing.T) {
	f := newFeatures(t)
	ctx := t.Context()
	alice, bob, charlie := f.account("alice"), f.account("bob"), f.account("charlie")
	direct, other := f.direct(alice, bob), f.direct(charlie, bob)
	wantError := func(step string, err, want error) {
		t.Helper()
		if !errors.Is(err, want) {
			t.Fatalf("%s: %v, want %v", step, err, want)
		}
	}
	request := uuid.NewString()
	call, err := f.calls.Create(ctx, alice.id, direct, request, "audio")
	wantError("create", err, nil)
	retried, err := f.calls.Create(ctx, alice.id, direct, request, "audio")
	if err != nil || retried.ID != call.ID {
		t.Fatalf("retry started another call: %+v %v", retried, err)
	}
	_, err = f.calls.Create(ctx, charlie.id, direct, uuid.NewString(), "audio")
	wantError("outsider calls", err, callmodule.ErrForbidden)
	_, err = f.calls.Create(ctx, alice.id, direct, uuid.NewString(), "screen")
	wantError("unknown media", err, callmodule.ErrInvalid)
	_, err = f.calls.Create(ctx, charlie.id, other, uuid.NewString(), "video")
	wantError("callee is busy", err, callmodule.ErrBusy)
	_, err = f.calls.Transition(ctx, alice.id, call.ID, "accept", "")
	wantError("caller accepts own call", err, callmodule.ErrConflict)
	_, err = f.calls.Transition(ctx, charlie.id, call.ID, "end", "")
	wantError("outsider ends", err, callmodule.ErrForbidden)
	_, err = f.calls.Get(ctx, charlie.id, call.ID)
	wantError("outsider reads", err, callmodule.ErrNotFound)

	// Media servers are only given to the two people in the call.
	f.require(http.MethodGet, "/calls/"+call.ID+"/ice-config", charlie.token, nil, http.StatusNotFound, nil)
	var ice struct {
		Servers []callmodule.ICEServer `json:"iceServers"`
	}
	f.require(http.MethodGet, "/calls/"+call.ID+"/ice-config", bob.token, nil, http.StatusOK, &ice)
	if len(ice.Servers) != 2 || ice.Servers[1].Credential == "" {
		t.Fatalf("ICE = %+v", ice)
	}
	offer := map[string]any{"type": "call.offer", "payload": map[string]string{"sdp": "x"}}
	f.require(http.MethodPost, "/calls/"+call.ID+"/signal", alice.token, offer, http.StatusConflict, nil)
	accepted, err := f.calls.Transition(ctx, bob.id, call.ID, "accept", "")
	if err != nil || accepted.Status != "connecting" {
		t.Fatalf("accept = %+v %v", accepted, err)
	}
	f.require(http.MethodPost, "/calls/"+call.ID+"/signal", bob.token, offer, http.StatusForbidden, nil)
	f.require(http.MethodPost, "/calls/"+call.ID+"/signal", alice.token, offer, http.StatusNoContent, nil)
	active, err := f.calls.Transition(ctx, alice.id, call.ID, "connected", "")
	if err != nil || active.Status != "active" || active.ConnectedAt == nil {
		t.Fatalf("connected = %+v %v", active, err)
	}
	for range 2 { // Both sides hang up.
		ended, err := f.calls.Transition(ctx, bob.id, call.ID, "end", "")
		if err != nil || ended.Status != "ended" || ended.EndReason != "completed" {
			t.Fatalf("end = %+v %v", ended, err)
		}
	}

	missed, err := f.calls.Create(ctx, charlie.id, other, uuid.NewString(), "video")
	wantError("callee is free again", err, nil)
	if _, err := f.pool.Exec(ctx, `UPDATE calls SET ring_expires_at=now()-interval '1 second' WHERE external_id=$1::uuid`, missed.ID); err != nil {
		t.Fatal(err)
	}
	wantError("expire", f.calls.Expire(ctx), nil)
	missed, err = f.calls.Get(ctx, bob.id, missed.ID)
	if err != nil || missed.Status != "ended" || missed.EndReason != "missed" {
		t.Fatalf("unanswered call = %+v %v", missed, err)
	}
	var history messagedto.MessagePageResponse
	f.require(http.MethodGet, "/threads/"+direct+"/messages", bob.token, nil, http.StatusOK, &history)
	if len(history.Messages) != 1 || history.Messages[0].Kind != "system" {
		t.Fatalf("call history = %+v", history.Messages)
	}
}

func TestGroupCallIntegration(t *testing.T) {
	f := newFeatures(t)
	ctx := t.Context()
	members := []recoveryAccount{f.account("a"), f.account("b"), f.account("c"), f.account("d"), f.account("e")}
	outsider := f.account("outsider")
	group := f.group(members[0], members[1:]...)
	if _, _, err := f.calls.CreateGroupCall(ctx, outsider.id, group, "audio"); !errors.Is(err, callmodule.ErrForbidden) {
		t.Fatalf("outsider: %v", err)
	}
	call, created, err := f.calls.CreateGroupCall(ctx, members[0].id, group, "video")
	if err != nil || !created {
		t.Fatalf("create: %v %v", created, err)
	}
	if same, created, err := f.calls.CreateGroupCall(ctx, members[1].id, group, "video"); err != nil || created || same.ID != call.ID {
		t.Fatalf("second member started another call: %+v %v %v", same, created, err)
	}
	device := uuid.NewString()
	sessions := make([]string, 4)
	for index := range sessions {
		joined, err := f.calls.JoinGroupCall(ctx, members[index].id, call.ID, device)
		if err != nil {
			t.Fatal(err)
		}
		sessions[index] = joined.SelfSessionID
	}
	if again, err := f.calls.JoinGroupCall(ctx, members[0].id, call.ID, device); err != nil || again.SelfSessionID != sessions[0] {
		t.Fatalf("rejoin after reload: %v", err)
	}
	if _, err := f.calls.JoinGroupCall(ctx, members[0].id, call.ID, uuid.NewString()); !errors.Is(err, callmodule.ErrBusy) {
		t.Fatalf("second device: %v", err)
	}
	if _, err := f.calls.JoinGroupCall(ctx, members[4].id, call.ID, device); !errors.Is(err, callmodule.ErrFull) {
		t.Fatalf("fifth participant: %v", err)
	}
	if _, _, err := f.calls.ValidateGroupSignal(ctx, members[0].id, call.ID, sessions[0], sessions[1], device); !errors.Is(err, callmodule.ErrForbidden) {
		t.Fatalf("signal before ready: %v", err)
	}
	for index := range 2 {
		if _, err := f.calls.ReadyGroupCall(ctx, members[index].id, call.ID, sessions[index], device); err != nil {
			t.Fatal(err)
		}
	}
	if _, target, err := f.calls.ValidateGroupSignal(ctx, members[0].id, call.ID, sessions[0], sessions[1], device); err != nil || target != members[1].id {
		t.Fatalf("signal target = %q %v", target, err)
	}
	if _, _, err := f.calls.ValidateGroupSignal(ctx, members[1].id, call.ID, sessions[0], sessions[1], device); !errors.Is(err, callmodule.ErrForbidden) {
		t.Fatalf("signal as someone else: %v", err)
	}
	if _, err := f.calls.LeaveGroupCall(ctx, members[3].id, call.ID, sessions[3], device); err != nil {
		t.Fatal(err)
	}
	if joined, err := f.calls.JoinGroupCall(ctx, members[4].id, call.ID, device); err != nil || len(joined.Participants) != 4 {
		t.Fatalf("free place: %+v %v", joined.Participants, err)
	}
	if _, err := f.calls.EndGroupCall(ctx, members[1].id, call.ID); !errors.Is(err, callmodule.ErrForbidden) {
		t.Fatalf("participant ended the call for everyone: %v", err)
	}
	if ended, err := f.calls.EndGroupCall(ctx, members[0].id, call.ID); err != nil || ended.Status != "ended" || len(ended.Participants) != 0 {
		t.Fatalf("end = %+v %v", ended, err)
	}
	if _, err := f.calls.JoinGroupCall(ctx, members[0].id, call.ID, device); !errors.Is(err, callmodule.ErrConflict) {
		t.Fatalf("join after end: %v", err)
	}
	if _, created, err := f.calls.CreateGroupCall(ctx, members[1].id, group, "audio"); err != nil || !created {
		t.Fatalf("next call: %v %v", created, err)
	}
}
