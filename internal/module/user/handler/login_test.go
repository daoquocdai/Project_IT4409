package handler_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/daoquocdai/chat-api/internal/module/user/handler"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
)

type loginOnly struct {
	noAuthCalls
	calls int
	err   error
}

func (s *loginOnly) Login(context.Context, string, string) (model.LoginResult, error) {
	s.calls++
	return model.LoginResult{AccessToken: "token", UserID: "user"}, s.err
}

type limiter struct {
	wait      time.Duration
	err       error
	attempts  []string
	succeeded []string
}

func (l *limiter) Attempt(_ context.Context, address, username string) (time.Duration, error) {
	l.attempts = append(l.attempts, address+"/"+username)
	return l.wait, l.err
}

func (l *limiter) Succeeded(_ context.Context, address, username string) error {
	l.succeeded = append(l.succeeded, address+"/"+username)
	return l.err
}

func TestLoginLimitAndSession(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, test := range []struct {
		name                  string
		limiter               limiter
		loginErr              error
		status                int
		retryAfter            string
		calls, forgiven, news int
	}{
		{name: "success clears failures and starts a session", status: 200, calls: 1, forgiven: 1, news: 1},
		{name: "wrong password keeps the failure", loginErr: model.ErrInvalidCredentials, status: 401, calls: 1},
		{name: "blocked before the password is checked", limiter: limiter{wait: 1500 * time.Millisecond}, status: 429, retryAfter: "2"},
		{name: "Redis failure does not lock users out", limiter: limiter{err: errors.New("redis down")}, status: 200, calls: 1, forgiven: 1, news: 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			service := &loginOnly{err: test.loginErr}
			h := handler.New(service)
			h.Limiter = &test.limiter
			var started []string
			h.StartSession = func(_ *gin.Context, accessToken string) { started = append(started, accessToken) }
			router := gin.New()
			router.POST("/auth/login", h.Login)
			request := httptest.NewRequest(http.MethodPost, "/auth/login", strings.NewReader(`{"username":" Alice ","auth_credential":"credential"}`))
			request.RemoteAddr = "192.0.2.7:1234"
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code != test.status || response.Header().Get("Retry-After") != test.retryAfter {
				t.Fatalf("response = %d, Retry-After %q", response.Code, response.Header().Get("Retry-After"))
			}
			if service.calls != test.calls || len(test.limiter.succeeded) != test.forgiven || len(started) != test.news {
				t.Fatalf("calls = %d, forgiven = %v, sessions = %v", service.calls, test.limiter.succeeded, started)
			}
			// Spelling variants of one account must share a counter.
			if len(test.limiter.attempts) != 1 || test.limiter.attempts[0] != "192.0.2.7/alice" {
				t.Fatalf("attempts = %v", test.limiter.attempts)
			}
		})
	}
}
