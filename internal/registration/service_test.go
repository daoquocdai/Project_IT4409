package registration

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/mail"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/daoquocdai/chat-api/config"
	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/module/user/dto"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

type fakeRepo struct{ calls int }
type fakeSender struct{ code string }

func TestNewUsesEmailConfig(t *testing.T) {
	email := config.EmailConfig{From: "sender@example.com", ClientID: "client", ClientSecret: "secret", RefreshToken: "refresh", OTPSecret: "12345678901234567890123456789012"}
	h := New(nil, &fakeRepo{}, email)
	sender, ok := h.sender.(*gmailSender)
	if !ok || sender.from != email.From || sender.clientID != email.ClientID || sender.clientSecret != email.ClientSecret || sender.refresh != email.RefreshToken || string(h.secret) != email.OTPSecret {
		t.Fatal("email config was not passed to registration")
	}
	email.OTPSecret = "short"
	if New(nil, &fakeRepo{}, email).sender != nil {
		t.Fatal("short OTP secret must not enable registration")
	}
}

func TestResetEmailIsDistinctAndRejectsInvalidCodes(t *testing.T) {
	h := New(nil, &fakeRepo{}, config.EmailConfig{})
	if err := h.SendPasswordResetOTP(context.Background(), "a@gmail.com", "123456"); err == nil {
		t.Fatal("unconfigured mailer must fail")
	}
	if err := h.SendPasswordResetOTP(context.Background(), "a@gmail.com", "12\r\n56"); err == nil {
		t.Fatal("malformed code must fail")
	}
	msg, err := mail.ReadMessage(strings.NewReader(passwordResetEmail("sender@gmail.com", "a@gmail.com", "123456")))
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := new(mime.WordDecoder).DecodeHeader(msg.Header.Get("Subject"))
	if err != nil || !strings.Contains(decoded, "đặt lại mật khẩu") {
		t.Fatal("incorrect reset email subject")
	}
}

// The real sender is exercised against a local stand-in for Google's token and
// Gmail endpoints, so the OAuth exchange and message encoding are covered.
func TestGmailSenderSendsThroughOAuth(t *testing.T) {
	var sent []string
	fail := false
	google := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/token":
			if r.FormValue("grant_type") != "refresh_token" || r.FormValue("refresh_token") != "refresh" || r.FormValue("client_id") != "client" || r.FormValue("client_secret") != "secret" {
				t.Errorf("unexpected token request %v", r.Form)
			}
			if fail {
				w.WriteHeader(400)
				w.Write([]byte(`{"error":"invalid_grant"}`))
				return
			}
			w.Write([]byte(`{"access_token":"access","token_type":"Bearer","expires_in":3600}`))
		case "/gmail/v1/users/me/messages/send":
			if r.Header.Get("Authorization") != "Bearer access" {
				t.Errorf("missing access token")
			}
			var body struct{ Raw string }
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
			}
			raw, err := base64.URLEncoding.WithPadding(base64.NoPadding).DecodeString(body.Raw)
			if err != nil {
				t.Error(err)
			}
			sent = append(sent, string(raw))
			w.Write([]byte(`{"id":"1"}`))
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	}))
	defer google.Close()
	h := New(nil, &fakeRepo{}, config.EmailConfig{From: "sender@gmail.com", ClientID: "client", ClientSecret: "secret", RefreshToken: "refresh", OTPSecret: strings.Repeat("s", 32), TestURL: google.URL + "/"})
	ctx := context.Background()
	for _, item := range []struct {
		send    func(context.Context, string, string) error
		subject string
	}{{h.sender.Send, "xác thực tài khoản"}, {h.sendLoginOTP, "đăng nhập bằng Gmail"}, {h.SendPasswordResetOTP, "đặt lại mật khẩu"}} {
		sent = nil
		if err := item.send(ctx, "alice@gmail.com", "123456"); err != nil {
			t.Fatal(err)
		}
		if len(sent) != 1 {
			t.Fatalf("sent %d messages", len(sent))
		}
		message, err := mail.ReadMessage(strings.NewReader(sent[0]))
		if err != nil {
			t.Fatal(err)
		}
		subject, err := new(mime.WordDecoder).DecodeHeader(message.Header.Get("Subject"))
		if err != nil || !strings.Contains(subject, item.subject) || message.Header.Get("To") != "alice@gmail.com" {
			t.Fatalf("unexpected message %q", subject)
		}
	}
	fail = true
	if err := h.sender.Send(ctx, "alice@gmail.com", "123456"); err == nil || !strings.Contains(err.Error(), "invalid_grant") || strings.Contains(err.Error(), "secret") {
		t.Fatalf("revoked refresh token: %v", err)
	}
}

func (s *fakeSender) Send(_ context.Context, _ string, code string) error { s.code = code; return nil }

func (r *fakeRepo) CreateAccount(_ context.Context, a model.AccountRegistration) (model.User, error) {
	r.calls++
	return model.User{Username: a.Username}, nil
}
func requestVerify(h *Handler, id, code string) int {
	body, _ := json.Marshal(map[string]string{"verification_id": id, "code": code})
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("POST", "/auth/verify-email", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	h.Verify(c)
	return w.Code
}
func TestVerificationIsSingleUseAndExpires(t *testing.T) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	repo := &fakeRepo{}
	h := &Handler{redis: client, repo: repo, secret: []byte("12345678901234567890123456789012")}
	id, err := randomID()
	if err != nil {
		t.Fatal(err)
	}
	key := "register:pending:" + id
	data, _ := json.Marshal(model.AccountRegistration{Username: "alice", Email: "alice@gmail.com"})
	ctx := context.Background()
	client.HSet(ctx, key, "account", data, "otp", h.digest(id, "123456"), "attempts", 0)
	client.Expire(ctx, key, lifetime)
	if got := requestVerify(h, id, "000000"); got != 400 {
		t.Fatalf("wrong OTP status %d", got)
	}
	if got := requestVerify(h, id, "123456"); got != 201 {
		t.Fatalf("valid OTP status %d", got)
	}
	if got := requestVerify(h, id, "123456"); got != 400 {
		t.Fatalf("replay status %d", got)
	}
	if repo.calls != 1 {
		t.Fatalf("created %d accounts", repo.calls)
	}
	client.HSet(ctx, key, "account", data, "otp", h.digest(id, "123456"), "attempts", 0)
	client.Expire(ctx, key, time.Second)
	server.FastForward(2 * time.Second)
	if got := requestVerify(h, id, "123456"); got != 400 {
		t.Fatalf("expired OTP status %d", got)
	}
}
func TestVerificationLimitsAttempts(t *testing.T) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	repo := &fakeRepo{}
	h := &Handler{redis: client, repo: repo, secret: []byte("12345678901234567890123456789012")}
	id, _ := randomID()
	key := "register:pending:" + id
	client.HSet(context.Background(), key, "account", "{}", "otp", h.digest(id, "123456"), "attempts", 0)
	for i := 0; i < 5; i++ {
		if got := requestVerify(h, id, "000000"); got != 400 {
			t.Fatal(got)
		}
	}
	if got := requestVerify(h, id, "123456"); got != 400 {
		t.Fatalf("attempt limit status %d", got)
	}
	if repo.calls != 0 {
		t.Fatal("account created after too many attempts")
	}
}

func TestResendReplacesCodeAndPreservesExpiry(t *testing.T) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	repo := &fakeRepo{}
	sender := &fakeSender{}
	h := &Handler{redis: client, repo: repo, sender: sender, secret: []byte("12345678901234567890123456789012")}
	id, _ := randomID()
	key := "register:pending:" + id
	account, _ := json.Marshal(model.AccountRegistration{Username: "alice", Email: "alice@gmail.com"})
	ctx := context.Background()
	client.HSet(ctx, key, "account", account, "otp", h.digest(id, "123456"), "attempts", 0)
	client.Expire(ctx, key, lifetime)
	resend := func() int {
		body, _ := json.Marshal(map[string]string{"verification_id": id})
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("POST", "/auth/resend-otp", bytes.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		h.Resend(c)
		return w.Code
	}
	server.FastForward(time.Minute)
	if got := resend(); got != 200 {
		t.Fatalf("resend %d", got)
	}
	// Impatient clicks neither replace the code nor use up the hourly limit.
	mailed := sender.code
	for range 10 {
		if got := resend(); got != 429 {
			t.Fatalf("resend cooldown %d", got)
		}
	}
	if sender.code != mailed || client.HGet(ctx, key, "otp").Val() != h.digest(id, mailed) {
		t.Fatal("refused resend replaced the code")
	}
	if used := client.Get(ctx, rateKey("register", "alice@gmail.com")).Val(); used != "1" {
		t.Fatalf("refused resends counted against the limit: %s", used)
	}
	if ttl := client.TTL(ctx, key).Val(); ttl > 4*time.Minute || ttl <= 0 {
		t.Fatalf("resend changed expiry: %s", ttl)
	}
	if sender.code != "123456" {
		if got := requestVerify(h, id, "123456"); got != 400 {
			t.Fatalf("old OTP status %d", got)
		}
	}
	if got := requestVerify(h, id, sender.code); got != 201 {
		t.Fatalf("new OTP status %d", got)
	}
}
func TestNormalizeEmail(t *testing.T) {
	for _, value := range []string{"Alice@Gmail.com", " alice@gmail.com "} {
		if _, err := normalizeEmail(value); err != nil {
			t.Errorf("reject %q", value)
		}
	}
	for _, value := range []string{"a@example.com", "a@gmail.com\r\nBcc:x@y.com", "A <a@gmail.com>"} {
		if _, err := normalizeEmail(value); err == nil {
			t.Errorf("accept %q", value)
		}
	}
}

func TestStartThenVerifyKeepsCredentialHashed(t *testing.T) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	repo := &fakeRepo{}
	sender := &fakeSender{}
	h := &Handler{redis: client, repo: repo, sender: sender, secret: []byte("12345678901234567890123456789012")}
	identity, _ := e2ee.GenerateKeyPair()
	signed, _ := e2ee.GenerateKeyPair()
	signature, err := e2ee.SignPrekey(identity.Private, signed.Public)
	if err != nil {
		t.Fatal(err)
	}
	b64 := base64.StdEncoding.EncodeToString
	bundle := e2ee.UploadRequest{IdentityPublicKey: b64(identity.Public[:]), SignedPrekey: e2ee.SignedPrekey{KeyID: 1, PublicKey: b64(signed.Public[:]), Signature: b64(signature[:])}}
	for i := int64(2); i <= 21; i++ {
		pair, e := e2ee.GenerateKeyPair()
		if e != nil {
			t.Fatal(e)
		}
		bundle.OneTimePrekeys = append(bundle.OneTimePrekeys, e2ee.PublicPrekey{KeyID: i, PublicKey: b64(pair.Public[:])})
	}
	credential := b64(bytes.Repeat([]byte{5}, 32))
	registration := dto.RegisterRequest{Username: "alice", AuthCredential: credential, KDF: e2ee.KDFProfile{Version: 1, Algorithm: "argon2id", Salt: b64(bytes.Repeat([]byte{2}, 16)), MemoryKiB: 65536, Iterations: 3, Parallelism: 4}, PublicBundle: bundle, AccountVault: e2ee.EncryptedRecord{Version: 1, Nonce: b64(bytes.Repeat([]byte{3}, 12)), Ciphertext: b64(bytes.Repeat([]byte{4}, 32))}}
	body, _ := json.Marshal(map[string]any{"email": "alice@gmail.com", "registration": registration})
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("POST", "/auth/register", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	h.Start(c)
	if w.Code != 202 {
		t.Fatalf("start: %d %s", w.Code, w.Body.String())
	}
	var response struct {
		ID string `json:"verification_id"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	raw, err := client.HGet(context.Background(), "register:pending:"+response.ID, "account").Result()
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains([]byte(raw), []byte(credential)) {
		t.Fatal("raw credential stored in Redis")
	}
	if sender.code == "" {
		t.Fatal("email was not sent")
	}
	if got := requestVerify(h, response.ID, sender.code); got != 201 {
		t.Fatalf("verify status %d", got)
	}
	if repo.calls != 1 {
		t.Fatal("account not created")
	}
}

func TestVerificationEmailHasBothAlternatives(t *testing.T) {
	message, err := mail.ReadMessage(strings.NewReader(verificationEmail("sender@gmail.com", "alice@gmail.com", "123456")))
	if err != nil {
		t.Fatal(err)
	}
	media, params, err := mime.ParseMediaType(message.Header.Get("Content-Type"))
	if err != nil || media != "multipart/alternative" {
		t.Fatal("invalid multipart message")
	}
	parts := multipart.NewReader(message.Body, params["boundary"])
	for _, want := range []string{"text/plain", "text/html"} {
		part, err := parts.NextPart()
		if err != nil {
			t.Fatal(err)
		}
		kind, _, err := mime.ParseMediaType(part.Header.Get("Content-Type"))
		if err != nil || kind != want {
			t.Fatalf("got %s, want %s", kind, want)
		}
	}
}
