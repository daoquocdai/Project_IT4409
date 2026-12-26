package registration

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/module/user/dto"
	userrepository "github.com/daoquocdai/chat-api/internal/module/user/repository"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

func TestSharedEmailRegistrationIntegration(t *testing.T) {
	url := os.Getenv("SHARED_EMAIL_REGISTRATION_DATABASE_URL")
	if url == "" {
		t.Skip("requires a migrated isolated PostgreSQL database")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	email := suffix + "@gmail.com"
	alice := "alice_" + suffix
	bob := "bob_" + suffix
	defer pool.Exec(ctx, `DELETE FROM users WHERE lower(email)=lower($1)`, email)
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	sender := &fakeSender{}
	h := &Handler{redis: client, repo: userrepository.New(pool), sender: sender, secret: []byte("12345678901234567890123456789012")}
	gin.SetMode(gin.TestMode)
	send := func(handler gin.HandlerFunc, payload any) *httptest.ResponseRecorder {
		body, _ := json.Marshal(payload)
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("POST", "/", bytes.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		handler(c)
		return w
	}
	start := func(username, password string) (string, string, e2ee.KDFProfile) {
		profile, e := e2ee.NewKDFProfile()
		if e != nil {
			t.Fatal(e)
		}
		keys, e := e2ee.DeriveCredentials(username, password, profile)
		if e != nil {
			t.Fatal(e)
		}
		vault, bundle, e := e2ee.GenerateAccountVault()
		if e != nil {
			t.Fatal(e)
		}
		encrypted, e := e2ee.EncryptAccountVault(keys.VaultKey, username, profile, bundle, vault)
		if e != nil {
			t.Fatal(e)
		}
		sender.code = ""
		w := send(h.Start, map[string]any{"email": email, "registration": dto.RegisterRequest{Username: username, AuthCredential: keys.AuthCredential, KDF: profile, PublicBundle: bundle, AccountVault: encrypted}})
		if w.Code != 202 || sender.code == "" {
			t.Fatalf("registration OTP not sent: %d", w.Code)
		}
		var response struct {
			ID string `json:"verification_id"`
		}
		if json.Unmarshal(w.Body.Bytes(), &response) != nil || response.ID == "" {
			t.Fatal("missing verification id")
		}
		return response.ID, sender.code, profile
	}
	id, otp, aliceKDF := start(alice, "First password!")
	if got := requestVerify(h, id, otp); got != 201 {
		t.Fatalf("first registration: %d", got)
	}
	id, otp, _ = start(bob, "First password!")
	w := send(h.Profiles, advisoryRequest{ID: id, Code: otp})
	if w.Code != 200 {
		t.Fatalf("profiles: %d", w.Code)
	}
	var profiles struct {
		Profiles []struct {
			Username string `json:"username"`
		} `json:"profiles"`
	}
	if json.Unmarshal(w.Body.Bytes(), &profiles) != nil || len(profiles.Profiles) != 1 || profiles.Profiles[0].Username != alice {
		t.Fatal("verified Gmail profiles incorrect")
	}
	same, err := e2ee.DeriveCredentials(alice, "First password!", aliceKDF)
	if err != nil {
		t.Fatal(err)
	}
	w = send(h.CheckPassword, advisoryRequest{ID: id, Code: otp, Candidates: map[string]string{alice: same.AuthCredential}})
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"duplicate":true`) {
		t.Fatalf("duplicate password not warned: %d", w.Code)
	}
	id, otp, _ = start(bob, "Second password!")
	different, err := e2ee.DeriveCredentials(alice, "Second password!", aliceKDF)
	if err != nil {
		t.Fatal(err)
	}
	w = send(h.CheckPassword, advisoryRequest{ID: id, Code: otp, Candidates: map[string]string{alice: different.AuthCredential}})
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"duplicate":false`) {
		t.Fatalf("different password check: %d", w.Code)
	}
	if got := requestVerify(h, id, otp); got != 201 {
		t.Fatalf("shared email registration: %d", got)
	}
	var count, ids int
	if err = pool.QueryRow(ctx, `SELECT count(*),count(DISTINCT external_id) FROM users WHERE lower(email)=lower($1)`, email).Scan(&count, &ids); err != nil || count != 2 || ids != 2 {
		t.Fatalf("shared email accounts incorrect: %v", err)
	}
}
