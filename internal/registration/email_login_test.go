package registration

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

type loginRepo struct {
	fakeRepo
	accounts map[string][]model.AuthParams
}

func (r *loginRepo) RegistrationProfiles(_ context.Context, email string) ([]model.AuthParams, error) {
	return append([]model.AuthParams{}, r.accounts[email]...), nil
}
func (r *loginRepo) RegistrationPasswordMatches(context.Context, string, map[string]string) (bool, error) {
	return false, nil
}
func (r *loginRepo) RegistrationAvailable(_ context.Context, username, _ string) (bool, error) {
	return username != "taken", nil
}

type channelSender chan string

func (s channelSender) Send(_ context.Context, to, code string) error {
	s <- to + " " + code
	return nil
}

func post(handler gin.HandlerFunc, payload any) *httptest.ResponseRecorder {
	gin.SetMode(gin.TestMode)
	body, _ := json.Marshal(payload)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("POST", "/", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	handler(c)
	return w
}

func loginFixture(t *testing.T) (*Handler, *miniredis.Miniredis, channelSender) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { client.Close() })
	sender := make(channelSender, 8)
	repo := &loginRepo{accounts: map[string][]model.AuthParams{"shared@gmail.com": {{Username: "alice"}, {Username: "bob"}}}}
	return &Handler{redis: client, repo: repo, sender: sender, secret: []byte(strings.Repeat("s", 32))}, server, sender
}

func startLogin(t *testing.T, h *Handler, email string) string {
	t.Helper()
	w := post(h.StartLogin, map[string]string{"email": email})
	var response struct {
		ID string `json:"verification_id"`
	}
	if w.Code != 202 || json.Unmarshal(w.Body.Bytes(), &response) != nil || !validID(response.ID) {
		t.Fatalf("start: %d %s", w.Code, w.Body)
	}
	if strings.Contains(w.Body.String(), "alice") {
		t.Fatal("usernames revealed before the code was verified")
	}
	return response.ID
}

func mailedCode(t *testing.T, sender channelSender) string {
	t.Helper()
	select {
	case message := <-sender:
		to, code, _ := strings.Cut(message, " ")
		if to != "shared@gmail.com" {
			t.Fatalf("mailed %s", to)
		}
		return code
	case <-time.After(5 * time.Second):
		t.Fatal("no code was mailed")
		return ""
	}
}

func TestGmailLoginListsAccountsOnlyAfterVerification(t *testing.T) {
	h, _, sender := loginFixture(t)
	id := startLogin(t, h, " Shared@Gmail.com ")
	code := mailedCode(t, sender)
	wrong := "000000"
	if code == wrong {
		wrong = "000001"
	}
	if w := post(h.VerifyLogin, map[string]string{"verification_id": id, "code": wrong}); w.Code != 400 || strings.Contains(w.Body.String(), "alice") {
		t.Fatalf("wrong code: %d %s", w.Code, w.Body)
	}
	w := post(h.VerifyLogin, map[string]string{"verification_id": id, "code": code})
	var response struct {
		Accounts []model.AuthParams `json:"accounts"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &response) != nil || len(response.Accounts) != 2 || response.Accounts[0].Username != "alice" {
		t.Fatalf("verified: %d %s", w.Code, w.Body)
	}
	if w = post(h.VerifyLogin, map[string]string{"verification_id": id, "code": code}); w.Code != 400 {
		t.Fatalf("replayed code: %d", w.Code)
	}
}

func TestGmailLoginDoesNotRevealUnknownAddresses(t *testing.T) {
	h, server, sender := loginFixture(t)
	id := startLogin(t, h, "nobody@gmail.com")
	server.FastForward(time.Minute)
	if w := post(h.ResendLogin, map[string]string{"verification_id": id}); w.Code != 200 {
		t.Fatalf("resend: %d %s", w.Code, w.Body)
	}
	select {
	case message := <-sender:
		t.Fatalf("mailed an address without an account: %s", message)
	case <-time.After(100 * time.Millisecond):
	}
	if w := post(h.StartLogin, map[string]string{"email": "alice@example.com"}); w.Code != 400 {
		t.Fatalf("non-Gmail address: %d", w.Code)
	}
	h.sender = nil
	if w := post(h.StartLogin, map[string]string{"email": "shared@gmail.com"}); w.Code != 503 || !strings.Contains(w.Body.String(), "not configured") {
		t.Fatalf("unconfigured mail: %d %s", w.Code, w.Body)
	}
}

func TestGmailLoginLimits(t *testing.T) {
	h, server, sender := loginFixture(t)
	id := startLogin(t, h, "shared@gmail.com")
	first := mailedCode(t, sender)
	if w := post(h.ResendLogin, map[string]string{"verification_id": id}); w.Code != 429 {
		t.Fatalf("resend during cooldown: %d", w.Code)
	}
	server.FastForward(time.Minute)
	if w := post(h.ResendLogin, map[string]string{"verification_id": id}); w.Code != 200 {
		t.Fatalf("resend: %d %s", w.Code, w.Body)
	}
	second := mailedCode(t, sender)
	if first != second {
		if w := post(h.VerifyLogin, map[string]string{"verification_id": id, "code": first}); w.Code != 400 {
			t.Fatalf("replaced code accepted: %d", w.Code)
		}
	}
	server.FastForward(lifetime)
	if w := post(h.VerifyLogin, map[string]string{"verification_id": id, "code": second}); w.Code != 400 {
		t.Fatalf("expired code accepted: %d", w.Code)
	}
	if w := post(h.ResendLogin, map[string]string{"verification_id": id}); w.Code != 400 {
		t.Fatalf("resend after expiry: %d", w.Code)
	}

	id = startLogin(t, h, "shared@gmail.com")
	code := mailedCode(t, sender)
	guess := "000000"
	if code == guess {
		guess = "000001"
	}
	for range 5 {
		if w := post(h.VerifyLogin, map[string]string{"verification_id": id, "code": guess}); w.Code != 400 {
			t.Fatal(w.Code)
		}
	}
	if w := post(h.VerifyLogin, map[string]string{"verification_id": id, "code": code}); w.Code != 400 {
		t.Fatalf("accepted after too many guesses: %d", w.Code)
	}
	// Three emails are already counted: two starts and one resend.
	for range loginEmailsPerHour - 3 {
		startLogin(t, h, "shared@gmail.com")
		mailedCode(t, sender)
	}
	if w := post(h.StartLogin, map[string]string{"email": "shared@gmail.com"}); w.Code != 429 {
		t.Fatalf("hourly limit: %d", w.Code)
	}
}

func TestRegistrationReportsUnusableNamesImmediately(t *testing.T) {
	h, _, sender := loginFixture(t)
	for _, item := range []struct {
		username, message string
		status            int
	}{{" Taken ", "username already exists", 409}, {"someone@gmail.com", "username cannot be a Gmail address", 400}} {
		w := post(h.Start, map[string]any{"email": "new@gmail.com", "registration": map[string]any{
			"username": item.username, "auth_credential": "", "kdf": map[string]any{}, "public_bundle": map[string]any{}, "account_vault": map[string]any{},
		}})
		if w.Code != item.status || !strings.Contains(w.Body.String(), item.message) {
			t.Fatalf("%s: %d %s", item.username, w.Code, w.Body)
		}
	}
	if len(sender) != 0 {
		t.Fatal("a code was mailed for a refused registration")
	}
	if n, _ := h.redis.Exists(context.Background(), rateKey("register", "new@gmail.com")).Result(); n != 0 {
		t.Fatal("refused registration used up the email limit")
	}
}
