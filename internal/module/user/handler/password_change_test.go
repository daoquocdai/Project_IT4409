package handler

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/daoquocdai/chat-api/internal/module/user/service"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

type changeRepoFake struct {
	hash    string
	commits int
}

func (r *changeRepoFake) PasswordChangeHash(context.Context, string) (string, error) {
	return r.hash, nil
}
func (r *changeRepoFake) CommitPasswordChange(_ context.Context, _ string, expected, next string, _ service.WrappedVaultKey) (bool, error) {
	if expected != r.hash {
		return false, nil
	}
	r.hash = next
	r.commits++
	return true, nil
}
func (r *changeRepoFake) PasswordChangeEmail(context.Context, string) (string, error) {
	return "test@gmail.com", nil
}

type changeNotifierFake struct {
	called chan bool
	fail   bool
}

func (n changeNotifierFake) SendPasswordChangeNotification(context.Context, string, time.Time) error {
	n.called <- true
	if n.fail {
		return context.DeadlineExceeded
	}
	return nil
}

func TestChangePasswordNotifiesAfterCommit(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(map[bool]string{false: "mail success", true: "mail failure"}[fail], func(t *testing.T) {
			redisServer := miniredis.RunT(t)
			client := redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
			defer client.Close()
			old := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32))
			next := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{2}, 32))
			hash, _ := bcrypt.GenerateFromPassword([]byte(old), bcrypt.DefaultCost)
			repo := &changeRepoFake{hash: string(hash)}
			notifier := changeNotifierFake{called: make(chan bool, 1), fail: fail}
			handler := &PasswordChangeHandler{Changer: service.PasswordChanger{Repository: repo}, EmailRepository: repo, Notifier: notifier, Redis: client}
			body, _ := json.Marshal(map[string]any{"current_credential": old, "new_credential": next, "wrapped_vault_key": service.WrappedVaultKey{Version: 1, Nonce: base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{3}, 12)), Ciphertext: base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{4}, 48))}})
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest("PUT", "/account/password", bytes.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Set(middleware.AuthenticatedUserIDKey, "11111111-1111-4111-8111-111111111111")
			handler.Change(c)
			if w.Code != 200 || repo.commits != 1 {
				t.Fatalf("response %d, commits %d", w.Code, repo.commits)
			}
			select {
			case <-notifier.called:
			case <-time.After(3 * time.Second):
				t.Fatal("notification not attempted")
			}
			if bcrypt.CompareHashAndPassword([]byte(repo.hash), []byte(next)) != nil {
				t.Fatal("notification failure undid password change")
			}
		})
	}
}

func TestChangePasswordRejectsUnknownAndPlaintextFields(t *testing.T) {
	for _, body := range []string{`{"current_password":"example","new_password":"example","confirm_password":"example"}`, `{"user_id":"someone-else","current_credential":"x","new_credential":"y","wrapped_vault_key":{}}`} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("PUT", "/account/password", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set(middleware.AuthenticatedUserIDKey, "11111111-1111-4111-8111-111111111111")
		(&PasswordChangeHandler{}).Change(c)
		if w.Code != 400 {
			t.Fatalf("unexpected status %d", w.Code)
		}
	}
}
