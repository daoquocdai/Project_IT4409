package session

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	// One address guessing one account.
	accountAttempts = 10
	// One address trying many accounts. High enough for a shared network.
	addressAttempts = 100
	attemptWindow   = 15 * time.Minute
)

// Counting and expiry are one step: a crash cannot leave a counter without an end.
var countAttempt = redis.NewScript(`
local wait = 0
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  if count == 1 then redis.call('PEXPIRE', key, ARGV[1]) end
  if count > tonumber(ARGV[i + 1]) then wait = math.max(wait, redis.call('PTTL', key)) end
end
return wait`)

var forgetAttempt = redis.NewScript(`
redis.call('DEL', KEYS[1])
if redis.call('EXISTS', KEYS[2]) == 1 then redis.call('DECR', KEYS[2]) end
return 1`)

// LoginLimiter counts failed logins per address and account, never per account
// alone: otherwise anyone could lock another person out by guessing.
type LoginLimiter struct {
	client redis.Scripter
	prefix string
}

func NewLoginLimiter(client redis.Scripter, prefix string) *LoginLimiter {
	return &LoginLimiter{client: client, prefix: prefix}
}

// Attempt counts a login before its password is checked, so parallel guesses
// cannot pass the limit. A positive result is how long to wait.
func (l *LoginLimiter) Attempt(ctx context.Context, address, username string) (time.Duration, error) {
	wait, err := countAttempt.Run(ctx, l.client, l.keys(address, username),
		attemptWindow.Milliseconds(), accountAttempts, addressAttempts).Int64()
	return time.Duration(wait) * time.Millisecond, err
}

// Succeeded clears the account's failures and takes back this attempt.
func (l *LoginLimiter) Succeeded(ctx context.Context, address, username string) error {
	return forgetAttempt.Run(ctx, l.client, l.keys(address, username)).Err()
}

func (l *LoginLimiter) keys(address, username string) []string {
	account := sha256.Sum256([]byte(address + "\x00" + username))
	return []string{l.prefix + ":account:" + hex.EncodeToString(account[:]), l.prefix + ":address:" + address}
}
