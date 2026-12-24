package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/gin-gonic/gin"
)

type verifier map[string]string

func (v verifier) Verify(value string) (token.Session, error) {
	if user, ok := v[value]; ok {
		return token.Session{ID: "session-" + user, UserID: user}, nil
	}
	return token.Session{}, token.ErrInvalidToken
}

func TestAuthenticationSources(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.GET("/me", RequireAuthentication(verifier{"alice-token": "alice", "bob-token": "bob"}), func(c *gin.Context) {
		user, _ := AuthenticatedUserID(c)
		session, _ := AuthenticatedSession(c)
		c.String(http.StatusOK, user+" "+session.ID)
	})
	for _, test := range []struct {
		name, header, cookie, expected string
		status                         int
		body                           string
	}{
		{name: "bearer", header: "Bearer alice-token", status: 200, body: "alice session-alice"},
		{name: "cookie", cookie: "bob-token", status: 200, body: "bob session-bob"},
		{name: "bearer wins over cookie", header: "Bearer alice-token", cookie: "bob-token", status: 200, body: "alice session-alice"},
		{name: "bad bearer does not fall back to cookie", header: "Bearer nope", cookie: "bob-token", status: 401},
		{name: "other scheme does not fall back to cookie", header: "Basic abc", cookie: "bob-token", status: 401},
		{name: "nothing", status: 401},
		{name: "tab shows the cookie's account", cookie: "bob-token", expected: "bob", status: 200, body: "bob session-bob"},
		{name: "tab shows another account", cookie: "bob-token", expected: "alice", status: 401},
	} {
		request := httptest.NewRequest(http.MethodGet, "/me", nil)
		if test.header != "" {
			request.Header.Set("Authorization", test.header)
		}
		if test.cookie != "" {
			request.AddCookie(&http.Cookie{Name: SessionCookie, Value: test.cookie})
		}
		if test.expected != "" {
			request.Header.Set(SessionUserHeader, test.expected)
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code != test.status || test.body != "" && response.Body.String() != test.body {
			t.Errorf("%s: %d %q", test.name, response.Code, response.Body.String())
		}
	}
}

func TestRejectCrossOrigin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(RejectCrossOrigin())
	ok := func(c *gin.Context) { c.Status(http.StatusNoContent) }
	router.GET("/", ok)
	router.POST("/", ok)
	for _, test := range []struct {
		name, method string
		headers      map[string]string
		status       int
	}{
		{"same origin", http.MethodPost, map[string]string{"Sec-Fetch-Site": "same-origin", "Origin": "https://chat.example"}, 204},
		{"API client", http.MethodPost, nil, 204},
		{"other site", http.MethodPost, map[string]string{"Sec-Fetch-Site": "cross-site", "Origin": "https://evil.example"}, 403},
		{"other subdomain", http.MethodPost, map[string]string{"Sec-Fetch-Site": "same-site", "Origin": "https://evil.chat.example"}, 403},
		{"old browser, other site", http.MethodPost, map[string]string{"Origin": "https://evil.example"}, 403},
		{"link from another site", http.MethodGet, map[string]string{"Sec-Fetch-Site": "cross-site"}, 204},
	} {
		request := httptest.NewRequest(test.method, "https://chat.example/", nil)
		for name, value := range test.headers {
			request.Header.Set(name, value)
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code != test.status {
			t.Errorf("%s: status %d, want %d", test.name, response.Code, test.status)
		}
	}
}
