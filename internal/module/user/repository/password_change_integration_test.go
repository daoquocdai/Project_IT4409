package repository_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/daoquocdai/chat-api/internal/middleware"
	userhandler "github.com/daoquocdai/chat-api/internal/module/user/handler"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/daoquocdai/chat-api/internal/module/user/repository"
	"github.com/daoquocdai/chat-api/internal/module/user/service"
	"github.com/daoquocdai/chat-api/internal/social"
	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

type failingNotifier struct{ called chan struct{} }

func (n failingNotifier) SendPasswordChangeNotification(context.Context, string, time.Time) error {
	close(n.called)
	return errors.New("simulated email failure")
}

// This test requires a disposable database; it creates a users table.
func TestPasswordChangePostgresAtomicity(t *testing.T) {
	url := os.Getenv("PASSWORD_CHANGE_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated PostgreSQL")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	_, err = pool.Exec(ctx, `CREATE TABLE users (id BIGSERIAL PRIMARY KEY, external_id uuid UNIQUE NOT NULL, username text NOT NULL DEFAULT 'alice', email text DEFAULT 'alice@gmail.com', created_at timestamptz NOT NULL DEFAULT now(), auth_credential_hash text NOT NULL, erased boolean NOT NULL DEFAULT false, delete_after timestamptz, account_vault jsonb NOT NULL)`)
	if err != nil {
		t.Fatal(err)
	}
	migration, err := os.ReadFile("../../../../db/migrations/20261226110000_password_change_state.sql")
	if err != nil {
		t.Fatal(err)
	}
	up := strings.SplitN(string(migration), "-- +goose Down", 2)[0]
	if _, err = pool.Exec(ctx, up); err != nil {
		t.Fatal(err)
	}
	old := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32))
	hash, err := bcrypt.GenerateFromPassword([]byte(old), bcrypt.DefaultCost)
	if err != nil {
		t.Fatal(err)
	}
	id := "11111111-1111-4111-8111-111111111111"
	_, err = pool.Exec(ctx, `INSERT INTO users(external_id,auth_credential_hash,account_vault) VALUES ($1,$2,'{"preserve":true}')`, id, string(hash))
	if err != nil {
		t.Fatal(err)
	}
	repo := repository.New(pool)
	changer := service.PasswordChanger{Repository: repo}
	wrapper := model.WrappedVaultKey{Version: 1, Nonce: base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{2}, 12)), Ciphertext: base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{3}, 48))}
	var successes atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			next := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{byte(4 + i)}, 32))
			if changer.Change(ctx, id, old, next, wrapper) == nil {
				successes.Add(1)
			}
		}(i)
	}
	wg.Wait()
	if successes.Load() != 1 {
		t.Fatalf("successful updates: %d", successes.Load())
	}
	var version int64
	var storedWrapper, vault string
	err = pool.QueryRow(ctx, `SELECT auth_version, wrapped_vault_key::text, account_vault::text FROM users WHERE external_id=$1`, id).Scan(&version, &storedWrapper, &vault)
	if err != nil {
		t.Fatal(err)
	}
	if version != 1 || !strings.Contains(storedWrapper, wrapper.Nonce) || !strings.Contains(vault, "true") {
		t.Fatal("transaction failed to preserve vault or update version and wrapper")
	}
	var currentHash string
	if err := pool.QueryRow(ctx, `SELECT auth_credential_hash FROM users WHERE external_id=$1`, id).Scan(&currentHash); err != nil {
		t.Fatal(err)
	}
	current := ""
	for _, value := range []byte{4, 5} {
		candidate := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{value}, 32))
		if bcrypt.CompareHashAndPassword([]byte(currentHash), []byte(candidate)) == nil {
			current = candidate
		}
	}
	if current == "" {
		t.Fatal("cannot identify committed credential")
	}
	redisServer := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	defer redisClient.Close()
	jwt, _ := token.NewJWT("integration-secret", time.Hour)
	oldToken, _ := jwt.CreateWithVersion(id, 1)
	notifier := failingNotifier{called: make(chan struct{})}
	handler := &userhandler.PasswordChangeHandler{Changer: changer, EmailRepository: repo, Notifier: notifier, Redis: redisClient}
	router := gin.New()
	guard := middleware.RequireAuthentication(jwt, social.Handler{Pool: pool}.Active)
	router.GET("/protected", guard, func(c *gin.Context) { c.Status(http.StatusOK) })
	router.PUT("/account/password", guard, handler.Change)
	send := func(method, path, bearer string, body any) *httptest.ResponseRecorder {
		data, _ := json.Marshal(body)
		request := httptest.NewRequest(method, path, bytes.NewReader(data))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Authorization", "Bearer "+bearer)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		return response
	}
	if response := send(http.MethodGet, "/protected", "invalid", nil); response.Code != 401 {
		t.Fatalf("invalid JWT: %d", response.Code)
	}
	next := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{8}, 32))
	body := map[string]any{"current_credential": base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{9}, 32)), "new_credential": next, "wrapped_vault_key": wrapper}
	if response := send(http.MethodPut, "/account/password", oldToken, body); response.Code != 400 {
		t.Fatalf("wrong current credential: %d", response.Code)
	}
	body["current_credential"] = current
	if response := send(http.MethodPut, "/account/password", oldToken, body); response.Code != 200 {
		t.Fatalf("password change: %d %s", response.Code, response.Body.String())
	}
	select {
	case <-notifier.called:
	case <-time.After(3 * time.Second):
		t.Fatal("notification not attempted")
	}
	if response := send(http.MethodGet, "/protected", oldToken, nil); response.Code != 401 {
		t.Fatalf("old JWT remained valid: %d", response.Code)
	}
	users := service.New(repo, jwt)
	if _, err := users.Login(ctx, "alice", current); err == nil {
		t.Fatal("old credential still accepted")
	}
	login, err := users.Login(ctx, "alice", next)
	if err != nil {
		t.Fatal(err)
	}
	if login.WrappedVaultKey == nil || *login.WrappedVaultKey != wrapper {
		t.Fatal("wrapped vault not returned on login")
	}
	if response := send(http.MethodGet, "/protected", login.AccessToken, nil); response.Code != 200 {
		t.Fatalf("new JWT rejected: %d", response.Code)
	}
	downParts := strings.SplitN(string(migration), "-- +goose Down", 2)
	if len(downParts) != 2 {
		t.Fatal("missing down migration")
	}
	if _, err := pool.Exec(ctx, downParts[1]); err == nil {
		t.Fatal("rollback accepted after password change")
	}
	var retained int64
	if err := pool.QueryRow(ctx, `SELECT auth_version FROM users WHERE external_id=$1`, id).Scan(&retained); err != nil || retained != 2 {
		t.Fatal("failed rollback damaged session state")
	}
}
