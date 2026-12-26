package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"sync"
	"sync/atomic"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

type passwordChangeMemory struct {
	mu      sync.Mutex
	hash    string
	wrapper WrappedVaultKey
}

func (r *passwordChangeMemory) PasswordChangeHash(_ context.Context, _ string) (string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.hash, nil
}
func (r *passwordChangeMemory) CommitPasswordChange(_ context.Context, _ string, expected, next string, wrapper WrappedVaultKey) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.hash != expected {
		return false, nil
	}
	r.hash = next
	r.wrapper = wrapper
	return true, nil
}
func passwordFixture(t *testing.T) (*passwordChangeMemory, string, string, WrappedVaultKey) {
	t.Helper()
	current := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32))
	next := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{2}, 32))
	hash, err := bcrypt.GenerateFromPassword([]byte(current), bcrypt.DefaultCost)
	if err != nil {
		t.Fatal(err)
	}
	return &passwordChangeMemory{hash: string(hash)}, current, next, WrappedVaultKey{Version: 1, Nonce: base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{3}, 12)), Ciphertext: base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{4}, 48))}
}
func TestPasswordChangerValidatesAndHashes(t *testing.T) {
	repo, current, next, wrapper := passwordFixture(t)
	changer := PasswordChanger{Repository: repo}
	ctx := context.Background()
	wrong := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{9}, 32))
	if err := changer.Change(ctx, "user", wrong, next, wrapper); !errors.Is(err, ErrCurrentCredential) {
		t.Fatalf("wrong current: %v", err)
	}
	if err := changer.Change(ctx, "user", current, current, wrapper); !errors.Is(err, ErrSameCredential) {
		t.Fatalf("same password: %v", err)
	}
	if err := changer.Change(ctx, "user", current, next, WrappedVaultKey{}); !errors.Is(err, ErrInvalidWrappedVaultKey) {
		t.Fatalf("invalid wrapper: %v", err)
	}
	if err := changer.Change(ctx, "user", current, next, wrapper); err != nil {
		t.Fatal(err)
	}
	if bcrypt.CompareHashAndPassword([]byte(repo.hash), []byte(next)) != nil || bcrypt.CompareHashAndPassword([]byte(repo.hash), []byte(current)) == nil {
		t.Fatal("credential was not replaced")
	}
	if repo.wrapper != wrapper {
		t.Fatal("wrapped vault key not committed")
	}
}
func TestPasswordChangerConcurrentChanges(t *testing.T) {
	repo, current, next, wrapper := passwordFixture(t)
	changer := PasswordChanger{Repository: repo}
	var successes atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if changer.Change(context.Background(), "user", current, next, wrapper) == nil {
				successes.Add(1)
			}
		}()
	}
	wg.Wait()
	if successes.Load() != 1 {
		t.Fatalf("expected one successful change, got %d", successes.Load())
	}
}
