package registration

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

type advisoryFake struct {
	fakeRepo
	profilesCalls, checkCalls int
}

func (r *advisoryFake) RegistrationProfiles(_ context.Context, email string) ([]model.AuthParams, error) {
	r.profilesCalls++
	if email != "alice@gmail.com" {
		panic("wrong email")
	}
	return []model.AuthParams{{Username: "existing"}}, nil
}
func (r *advisoryFake) RegistrationPasswordMatches(_ context.Context, email string, candidates map[string]string) (bool, error) {
	r.checkCalls++
	return email == "alice@gmail.com" && candidates["existing"] == base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{4}, 32)), nil
}

func TestAdvisoryRequiresValidEmailOTPAndDoesNotConsumeIt(t *testing.T) {
	gin.SetMode(gin.TestMode)
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	repo := &advisoryFake{}
	h := &Handler{redis: client, repo: repo, secret: []byte("12345678901234567890123456789012")}
	id, _ := randomID()
	account, _ := json.Marshal(model.AccountRegistration{Username: "new-user", Email: "alice@gmail.com"})
	key := "register:pending:" + id
	client.HSet(context.Background(), key, "account", account, "otp", h.digest(id, "123456"), "attempts", 0, "eligible", 1)
	client.Expire(context.Background(), key, lifetime)
	send := func(handler gin.HandlerFunc, code string, candidates map[string]string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(advisoryRequest{ID: id, Code: code, Candidates: candidates})
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("POST", "/", bytes.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		handler(c)
		return w
	}
	if response := send(h.Profiles, "000000", nil); response.Code != 400 || repo.profilesCalls != 0 {
		t.Fatal("profiles exposed without email verification")
	}
	if response := send(h.Profiles, "123456", nil); response.Code != 200 || !strings.Contains(response.Body.String(), "existing") {
		t.Fatalf("profiles: %d", response.Code)
	}
	credential := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{4}, 32))
	if response := send(h.CheckPassword, "123456", map[string]string{"existing": credential}); response.Code != 200 || !strings.Contains(response.Body.String(), `"duplicate":true`) {
		t.Fatalf("advisory: %d %s", response.Code, response.Body.String())
	}
	if got := requestVerify(h, id, "123456"); got != 201 {
		t.Fatalf("OTP was consumed by advisory: %d", got)
	}
	if got := requestVerify(h, id, "123456"); got != 400 {
		t.Fatalf("OTP reused: %d", got)
	}
}

func TestAdvisoryLocksOutRepeatedWrongCodes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	repo := &advisoryFake{}
	h := &Handler{redis: client, repo: repo, secret: []byte("12345678901234567890123456789012")}
	id, _ := randomID()
	account, _ := json.Marshal(model.AccountRegistration{Username: "new-user", Email: "alice@gmail.com"})
	key := "register:pending:" + id
	client.HSet(context.Background(), key, "account", account, "otp", h.digest(id, "123456"), "attempts", 0, "eligible", 1)
	client.Expire(context.Background(), key, lifetime)
	for range 5 {
		body, _ := json.Marshal(advisoryRequest{ID: id, Code: "000000"})
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("POST", "/", bytes.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		h.Profiles(c)
		if w.Code != 400 {
			t.Fatalf("incorrect code returned %d", w.Code)
		}
	}
	if client.Exists(context.Background(), key).Val() != 0 || repo.profilesCalls != 0 {
		t.Fatal("incorrect attempts did not invalidate OTP")
	}
}
