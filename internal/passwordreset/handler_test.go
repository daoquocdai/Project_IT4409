package passwordreset

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestOTPVerificationAndReplay(t *testing.T) {
	s := miniredis.RunT(t)
	r := redis.NewClient(&redis.Options{Addr: s.Addr()})
	defer r.Close()
	h := &Handler{Redis: r, Secret: []byte("01234567890123456789012345678901")}
	ctx := context.Background()
	id, _ := token()
	key := "reset:otp:" + h.mac(id)
	r.HSet(ctx, key, "user", "user-1", "previous_hash", "old-hash", "otp", h.mac(id+":123456"), "attempts", 0)
	r.Expire(ctx, key, 5*time.Minute)
	if _, err := verify.Run(ctx, r, []string{key, "reset:token:wrong"}, h.mac(id+":000000")).Text(); !errors.Is(err, redis.Nil) {
		t.Fatalf("wrong code: %v", err)
	}
	var count atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			result, err := verify.Run(ctx, r, []string{key, "reset:token:" + string(rune('a'+i))}, h.mac(id+":123456")).Text()
			if err == nil && result == "user-1" {
				count.Add(1)
			}
		}(i)
	}
	wg.Wait()
	if count.Load() != 1 {
		t.Fatalf("successful replays: %d", count.Load())
	}
}
func TestOTPAttemptsAndExpiry(t *testing.T) {
	s := miniredis.RunT(t)
	r := redis.NewClient(&redis.Options{Addr: s.Addr()})
	defer r.Close()
	h := &Handler{Redis: r, Secret: []byte("01234567890123456789012345678901")}
	ctx := context.Background()
	id, _ := token()
	key := "reset:otp:" + h.mac(id)
	r.HSet(ctx, key, "user", "user-1", "previous_hash", "old-hash", "otp", h.mac(id+":123456"), "attempts", 0)
	r.Expire(ctx, key, 5*time.Minute)
	for i := 0; i < 5; i++ {
		verify.Run(ctx, r, []string{key, "reset:token:x"}, h.mac(id+":000000"))
	}
	if _, err := verify.Run(ctx, r, []string{key, "reset:token:x"}, h.mac(id+":123456")).Text(); !errors.Is(err, redis.Nil) {
		t.Fatal("accepted after too many attempts")
	}
	r.HSet(ctx, key, "user", "user-1", "previous_hash", "old-hash", "otp", h.mac(id+":123456"), "attempts", 0)
	r.Expire(ctx, key, time.Second)
	s.FastForward(2 * time.Second)
	if _, err := verify.Run(ctx, r, []string{key, "reset:token:x"}, h.mac(id+":123456")).Text(); !errors.Is(err, redis.Nil) {
		t.Fatal("accepted expired OTP")
	}
}
func TestTokenValidation(t *testing.T) {
	s, e := token()
	if e != nil || !validToken(s) {
		t.Fatal("invalid generated token")
	}
	if validToken(s+"=") || validToken("invalid") {
		t.Fatal("accepted invalid token")
	}
}

func TestResendCooldownAndNoExpiryExtension(t *testing.T) {
	s := miniredis.RunT(t)
	r := redis.NewClient(&redis.Options{Addr: s.Addr()})
	defer r.Close()
	ctx := context.Background()
	key, cooldown, rate := "reset:otp:test", "reset:cooldown:test", "reset:rate:test"
	send := func(code string) int {
		result, err := resend.Run(ctx, r, []string{key, cooldown, rate}, code, resendsPerEmail).Int()
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	r.HSet(ctx, key, "user", "user-1", "email", "a@gmail.com", "otp", "old", "attempts", 2)
	r.Expire(ctx, key, 5*time.Minute)
	r.Set(ctx, cooldown, "1", time.Minute)
	if send("new") != -1 {
		t.Fatal("resend allowed before cooldown")
	}
	s.FastForward(time.Minute)
	if send("new") != 1 {
		t.Fatal("resend refused after cooldown")
	}
	if got := r.HGet(ctx, key, "otp").Val(); got != "new" {
		t.Fatal("code not replaced")
	}
	if got := r.HGet(ctx, key, "attempts").Val(); got != "2" {
		t.Fatal("resend reset verification attempts")
	}
	if ttl := r.TTL(ctx, key).Val(); ttl <= 0 || ttl > 4*time.Minute {
		t.Fatal("resend extended expiry")
	}
	// Over the hourly limit the code that was already mailed must keep working.
	s.FastForward(time.Minute)
	r.Set(ctx, rate, resendsPerEmail, time.Hour)
	if send("undelivered") != -2 || r.HGet(ctx, key, "otp").Val() != "new" || r.Exists(ctx, cooldown).Val() != 0 {
		t.Fatal("refused resend replaced the code or started a cooldown")
	}
	r.Del(ctx, key)
	if send("new") != 0 {
		t.Fatal("resend accepted for an expired challenge")
	}
}

func TestExpiredResetTokenRejected(t *testing.T) {
	s := miniredis.RunT(t)
	r := redis.NewClient(&redis.Options{Addr: s.Addr()})
	defer r.Close()
	h := &Handler{Redis: r, Secret: []byte("01234567890123456789012345678901")}
	reset, err := token()
	if err != nil {
		t.Fatal(err)
	}
	r.Set(context.Background(), "reset:token:"+h.mac(reset), "user-1", time.Second)
	s.FastForward(2 * time.Second)
	credential := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32))
	body := fmt.Sprintf(`{"reset_token":%q,"auth_credential":%q}`, reset, credential)
	if response := sendRequest(h.Reset, body); response.Code != 400 {
		t.Fatalf("expired token returned %d", response.Code)
	}
}
