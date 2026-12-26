package passwordreset

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

type testSender struct{ codes chan string }

func (s testSender) MailReady() bool { return true }

func (s testSender) SendPasswordResetOTP(_ context.Context, _ string, code string) error {
	s.codes <- code
	return nil
}
func sendRequest(fn gin.HandlerFunc, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	fn(c)
	return w
}
func TestIntegrationResetWithIsolatedPostgres(t *testing.T) {
	url := os.Getenv("PASSWORD_RESET_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated PostgreSQL")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec(ctx, `CREATE TABLE users (external_id uuid PRIMARY KEY, username text NOT NULL, email text, email_verified_at timestamptz, erased boolean NOT NULL DEFAULT false, delete_after timestamptz, auth_credential_hash text NOT NULL, kdf jsonb NOT NULL, account_vault jsonb NOT NULL);`)
	if err != nil {
		t.Fatal(err)
	}
	old := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32))
	oldHash, _ := bcrypt.GenerateFromPassword([]byte(old), bcrypt.DefaultCost)
	_, err = db.Exec(ctx, `INSERT INTO users(external_id,username,email,email_verified_at,auth_credential_hash,kdf,account_vault) VALUES ('11111111-1111-4111-8111-111111111111','alice','alice@gmail.com',now(),$1,'{}','{"preserve":true}')`, string(oldHash))
	if err != nil {
		t.Fatal(err)
	}
	server := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer redisClient.Close()
	sender := testSender{codes: make(chan string, 2)}
	h := &Handler{DB: db, Redis: redisClient, Sender: sender, Secret: []byte("12345678901234567890123456789012")}
	first := sendRequest(h.Start, `{"email":"alice@gmail.com"}`)
	if first.Code != 202 {
		t.Fatalf("start %d", first.Code)
	}
	var challenge struct {
		ID string `json:"verification_id"`
	}
	if json.Unmarshal(first.Body.Bytes(), &challenge) != nil || !validToken(challenge.ID) {
		t.Fatal("invalid challenge")
	}
	var otp string
	select {
	case otp = <-sender.codes:
	case <-time.After(3 * time.Second):
		t.Fatal("email not dispatched")
	}
	verifyBody, _ := json.Marshal(map[string]string{"verification_id": challenge.ID, "code": otp})
	verified := sendRequest(h.Verify, string(verifyBody))
	if verified.Code != 200 {
		t.Fatalf("verify %d", verified.Code)
	}
	var response struct {
		Token string `json:"reset_token"`
	}
	json.Unmarshal(verified.Body.Bytes(), &response)
	if !validToken(response.Token) {
		t.Fatal("invalid token")
	}
	updated := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{2}, 32))
	resetBody, _ := json.Marshal(map[string]string{"reset_token": response.Token, "auth_credential": updated})
	if w := sendRequest(h.Reset, string(resetBody)); w.Code != 200 {
		t.Fatalf("reset %d", w.Code)
	}
	if w := sendRequest(h.Reset, string(resetBody)); w.Code != 400 {
		t.Fatalf("replay %d", w.Code)
	}
	var stored, vault string
	if err := db.QueryRow(ctx, `SELECT auth_credential_hash,account_vault::text FROM users WHERE username='alice'`).Scan(&stored, &vault); err != nil {
		t.Fatal(err)
	}
	if bcrypt.CompareHashAndPassword([]byte(stored), []byte(updated)) != nil || bcrypt.CompareHashAndPassword([]byte(stored), []byte(old)) == nil || !strings.Contains(vault, "true") {
		t.Fatal("password or vault state incorrect")
	}
	// Two independent reset tokens issued against the same old credential cannot both win.
	firstToken, _ := token()
	secondToken, _ := token()
	for _, reset := range []string{firstToken, secondToken} {
		redisClient.Set(ctx, "reset:token:"+h.mac(reset), "11111111-1111-4111-8111-111111111111|"+stored, time.Minute)
	}
	results := make(chan int, 2)
	var wg sync.WaitGroup
	for index, reset := range []string{firstToken, secondToken} {
		wg.Add(1)
		go func(i int, reset string) {
			defer wg.Done()
			credential := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{byte(i + 3)}, 32))
			body, _ := json.Marshal(map[string]string{"reset_token": reset, "auth_credential": credential})
			results <- sendRequest(h.Reset, string(body)).Code
		}(index, reset)
	}
	wg.Wait()
	close(results)
	successes := 0
	for status := range results {
		if status == 200 {
			successes++
		} else if status != 400 {
			t.Fatalf("unexpected concurrent reset status %d", status)
		}
	}
	if successes != 1 {
		t.Fatalf("concurrent resets succeeded %d times", successes)
	}
	unknown := sendRequest(h.Start, `{"email":"nobody@gmail.com"}`)
	if unknown.Code != 202 {
		t.Fatalf("unknown email disclosed: %d", unknown.Code)
	}
	_, err = db.Exec(ctx, `INSERT INTO users(external_id,username,email,email_verified_at,auth_credential_hash,kdf,account_vault) VALUES ('22222222-2222-4222-8222-222222222222','bob','alice@gmail.com',now(),$1,'{}','{}')`, stored)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ body, want string }{
		{`{"email":"alice@gmail.com"}`, ""},
		{`{"email":"alice@gmail.com","username":"alice"}`, "11111111-1111-4111-8111-111111111111"},
		{`{"email":"alice@gmail.com","username":"bob"}`, "22222222-2222-4222-8222-222222222222"},
	} {
		w := sendRequest(h.Start, tc.body)
		if w.Code != 202 {
			t.Fatalf("shared email start: %d", w.Code)
		}
		var challenge struct {
			ID string `json:"verification_id"`
		}
		if json.Unmarshal(w.Body.Bytes(), &challenge) != nil {
			t.Fatal("invalid response")
		}
		if got := redisClient.HGet(ctx, "reset:otp:"+h.mac(challenge.ID), "user").Val(); got != tc.want {
			t.Fatalf("wrong account selected: %q", got)
		}
	}
}
