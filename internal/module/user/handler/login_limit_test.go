package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

type passwordService struct {
	UserService
	checked atomic.Int32
}

func (s *passwordService) Login(_ context.Context, _ string, credential string) (model.LoginResult, error) {
	s.checked.Add(1)
	if credential != "right" {
		return model.LoginResult{}, model.ErrInvalidCredentials
	}
	return model.LoginResult{AccessToken: "token", UserID: "user"}, nil
}

func TestLoginLimitsPasswordGuessing(t *testing.T) {
	gin.SetMode(gin.TestMode)
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	service := &passwordService{}
	h := New(service)
	h.Limiter = &LoginLimiter{Redis: client}
	router := gin.New()
	router.POST("/auth/login", h.Login)
	login := func(username, credential, ip string) int {
		body, _ := json.Marshal(map[string]string{"username": username, "auth_credential": credential})
		r := httptest.NewRequest(http.MethodPost, "/auth/login", bytes.NewReader(body))
		r.RemoteAddr = ip + ":1234"
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w.Code
	}

	for range loginFailuresPerClient - 1 {
		if got := login("alice", "wrong", "192.0.2.1"); got != 401 {
			t.Fatalf("wrong password: %d", got)
		}
	}
	if got := login("alice", "right", "192.0.2.1"); got != 200 {
		t.Fatalf("correct password before the limit: %d", got)
	}

	// Success resets the counter, so a full window of attempts is available again.
	service.checked.Store(0)
	var wg sync.WaitGroup
	var limited atomic.Int32
	for range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if login(" ALICE ", "wrong", "192.0.2.1") == 429 {
				limited.Add(1)
			}
		}()
	}
	wg.Wait()
	if service.checked.Load() != loginFailuresPerClient || limited.Load() != 50-loginFailuresPerClient {
		t.Fatalf("parallel guesses checked/limited = %d/%d", service.checked.Load(), limited.Load())
	}
	if got := login("alice", "right", "192.0.2.1"); got != 429 {
		t.Fatalf("limited client: %d", got)
	}
	if got := login("alice", "right", "192.0.2.2"); got != 200 {
		t.Fatalf("owner on another address was locked out: %d", got)
	}
	if got := login("bob", "right", "192.0.2.1"); got != 200 {
		t.Fatalf("another account was locked out: %d", got)
	}
	server.FastForward(loginWindowSeconds * time.Second)
	if got := login("alice", "right", "192.0.2.1"); got != 200 {
		t.Fatalf("limit did not expire: %d", got)
	}
}
