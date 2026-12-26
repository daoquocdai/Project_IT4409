package passwordreset

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

func TestCleanupUserPreservesOtherUsersAndIsRetryable(t *testing.T) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	defer client.Close()
	ctx := context.Background()
	client.HSet(ctx, "reset:otp:a", "user", "user-a")
	client.HSet(ctx, "reset:otp:b", "user", "user-b")
	client.Set(ctx, "reset:token:a", "user-a|hash", time.Minute)
	client.Set(ctx, "reset:token:b", "user-ab|hash", time.Minute)
	if err := CleanupUser(ctx, client, "user-a"); err != nil {
		t.Fatal(err)
	}
	if err := CleanupUser(ctx, client, "user-a"); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"reset:otp:a", "reset:token:a"} {
		if client.Exists(ctx, key).Val() != 0 {
			t.Fatalf("key was not removed: %s", key)
		}
	}
	for _, key := range []string{"reset:otp:b", "reset:token:b"} {
		if client.Exists(ctx, key).Val() != 1 {
			t.Fatalf("other user's key removed: %s", key)
		}
	}
}

func TestCleanupUserRealRedis(t *testing.T) {
	addr := os.Getenv("CLEANUP_TEST_REDIS_ADDR")
	if addr == "" {
		t.Skip("set CLEANUP_TEST_REDIS_ADDR to an isolated Redis instance")
	}
	client := redis.NewClient(&redis.Options{Addr: addr})
	defer client.Close()
	ctx := context.Background()
	const user = "integration-test-user"
	if err := client.HSet(ctx, "reset:otp:real-test", "user", user).Err(); err != nil {
		t.Fatal(err)
	}
	if err := client.Set(ctx, "reset:cooldown:real-test", "1", time.Minute).Err(); err != nil {
		t.Fatal(err)
	}
	if err := client.Set(ctx, "reset:token:real-test", user+"|hash", time.Minute).Err(); err != nil {
		t.Fatal(err)
	}
	if err := CleanupUser(ctx, client, user); err != nil {
		t.Fatal(err)
	}
	if got := client.Exists(ctx, "reset:otp:real-test", "reset:cooldown:real-test", "reset:token:real-test").Val(); got != 0 {
		t.Fatalf("%d keys remain", got)
	}
}

func TestCleanupUserReturnsRedisFailure(t *testing.T) {
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr(), MaxRetries: -1, DialTimeout: 20 * time.Millisecond})
	defer client.Close()
	server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := CleanupUser(ctx, client, "user-a"); err == nil {
		t.Fatal("expected Redis error")
	}
}
