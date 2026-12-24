package session

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/gin-gonic/gin"
)

const (
	aliceID = "11111111-1111-4111-8111-111111111111"
	bobID   = "22222222-2222-4222-8222-222222222222"
)

type memoryStore struct {
	revoked map[string]time.Time
	err     error
}

func (s *memoryStore) Active(_ context.Context, _, sessionID string) (bool, error) {
	_, revoked := s.revoked[sessionID]
	return !revoked, s.err
}

func (s *memoryStore) Revoke(_ context.Context, sessionID string, expiresAt time.Time) error {
	if s.err == nil {
		s.revoked[sessionID] = expiresAt
	}
	return s.err
}

type fixture struct {
	store  *memoryStore
	tokens *token.JWT
	router *gin.Engine
}

func newFixture(t *testing.T, secure bool) fixture {
	t.Helper()
	gin.SetMode(gin.TestMode)
	tokens, err := token.NewJWT("session-test", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	store := &memoryStore{revoked: map[string]time.Time{}}
	handler := NewHandler(store, tokens, secure, time.Hour)
	router := gin.New()
	router.POST("/login", func(c *gin.Context) { handler.Start(c, c.Query("token")); c.Status(http.StatusOK) })
	router.POST("/logout", handler.Logout)
	router.GET("/me", middleware.RequireAuthentication(tokens, handler.Guard), func(c *gin.Context) { c.Status(http.StatusOK) })
	return fixture{store, tokens, router}
}

func (f fixture) send(method, path, cookie, user string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, nil)
	if cookie != "" {
		request.AddCookie(&http.Cookie{Name: middleware.SessionCookie, Value: cookie})
	}
	if user != "" {
		request.Header.Set(middleware.SessionUserHeader, user)
	}
	response := httptest.NewRecorder()
	f.router.ServeHTTP(response, request)
	return response
}

func (f fixture) login(t *testing.T, user string) string {
	t.Helper()
	value, err := f.tokens.Create(user)
	if err != nil {
		t.Fatal(err)
	}
	return value
}

func TestStartSetsAProtectedCookie(t *testing.T) {
	for _, secure := range []bool{false, true} {
		cookies := newFixture(t, secure).send(http.MethodPost, "/login?token=value", "", "").Result().Cookies()
		if len(cookies) != 1 {
			t.Fatalf("cookies = %v", cookies)
		}
		cookie := cookies[0]
		if cookie.Name != middleware.SessionCookie || cookie.Value != "value" || cookie.Path != "/" || cookie.MaxAge != 3600 ||
			!cookie.HttpOnly || cookie.Secure != secure || cookie.SameSite != http.SameSiteStrictMode {
			t.Fatalf("cookie = %+v", cookie)
		}
	}
}

func TestLogoutRevokesOnlyThisLogin(t *testing.T) {
	f := newFixture(t, false)
	first, second := f.login(t, aliceID), f.login(t, aliceID)
	response := f.send(http.MethodPost, "/logout", first, aliceID)
	cookies := response.Result().Cookies()
	if response.Code != http.StatusNoContent || len(cookies) != 1 || cookies[0].MaxAge >= 0 || cookies[0].Value != "" {
		t.Fatalf("logout = %d %v", response.Code, cookies)
	}
	if code := f.send(http.MethodGet, "/me", first, "").Code; code != http.StatusUnauthorized {
		t.Fatalf("logged out token still works: %d", code)
	}
	if code := f.send(http.MethodGet, "/me", second, "").Code; code != http.StatusOK {
		t.Fatalf("logout ended another device: %d", code)
	}
	if code := f.send(http.MethodPost, "/logout", first, aliceID).Code; code != http.StatusNoContent {
		t.Fatalf("repeated logout = %d", code)
	}
}

func TestLogoutFromAnOldTabKeepsTheNewAccount(t *testing.T) {
	f := newFixture(t, false)
	bob := f.login(t, bobID)
	response := f.send(http.MethodPost, "/logout", bob, aliceID)
	if response.Code != http.StatusNoContent || len(response.Result().Cookies()) != 0 || len(f.store.revoked) != 0 {
		t.Fatalf("old tab logged the new account out: %d", response.Code)
	}
}

func TestLogoutAlwaysClearsTheCookie(t *testing.T) {
	f := newFixture(t, false)
	if response := f.send(http.MethodPost, "/logout", "expired-or-broken", aliceID); response.Code != http.StatusNoContent || len(response.Result().Cookies()) != 1 {
		t.Fatalf("invalid token: %d", response.Code)
	}
	f.store.err = errors.New("database down")
	response := f.send(http.MethodPost, "/logout", f.login(t, aliceID), aliceID)
	if response.Code != http.StatusServiceUnavailable || len(response.Result().Cookies()) != 1 {
		t.Fatalf("failed revocation: %d", response.Code)
	}
}

func TestGuardFailsClosed(t *testing.T) {
	f := newFixture(t, false)
	f.store.err = errors.New("database down")
	if code := f.send(http.MethodGet, "/me", f.login(t, aliceID), "").Code; code != http.StatusInternalServerError {
		t.Fatalf("status = %d", code)
	}
}
