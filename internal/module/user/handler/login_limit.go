package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"strings"

	"github.com/redis/go-redis/v9"
)

// Password guesses allowed in one window. The tighter limit is per account and
// client address, so somebody guessing from elsewhere does not lock out the
// owner; the wider one bounds guessing spread over many addresses.
const (
	loginFailuresPerClient  = 10
	loginFailuresPerAccount = 100
	loginWindowSeconds      = 15 * 60
)

// reserveLogin counts an attempt before the password is checked. Counting first
// keeps a burst of parallel requests inside the limit.
var reserveLogin = redis.NewScript(`
for i,key in ipairs(KEYS) do
  if tonumber(redis.call('GET',key) or '0') >= tonumber(ARGV[i+1]) then return 0 end
end
for _,key in ipairs(KEYS) do
  if redis.call('INCR',key) == 1 then redis.call('EXPIRE',key,ARGV[1]) end
end
return 1`)

// releaseLogin forgets this client's failures after a correct password and takes
// back the attempt counted against the account.
var releaseLogin = redis.NewScript(`
redis.call('DEL',KEYS[1])
if tonumber(redis.call('GET',KEYS[2]) or '0') > 0 then redis.call('DECR',KEYS[2]) end
return 1`)

// LoginLimiter slows down password guessing against POST /auth/login.
type LoginLimiter struct{ Redis *redis.Client }

func loginLimitKeys(username, clientIP string) []string {
	username = strings.ToLower(strings.TrimSpace(username))
	digest := func(value string) string {
		sum := sha256.Sum256([]byte(value))
		return hex.EncodeToString(sum[:])
	}
	return []string{"login:fail:client:" + digest(username+"\x00"+clientIP), "login:fail:account:" + digest(username)}
}

// Reserve reports whether another attempt may be made.
func (l *LoginLimiter) Reserve(ctx context.Context, username, clientIP string) (bool, error) {
	allowed, err := reserveLogin.Run(ctx, l.Redis, loginLimitKeys(username, clientIP), loginWindowSeconds, loginFailuresPerClient, loginFailuresPerAccount).Int()
	return allowed == 1, err
}

// Succeeded clears the attempt recorded by Reserve.
func (l *LoginLimiter) Succeeded(ctx context.Context, username, clientIP string) error {
	return releaseLogin.Run(ctx, l.Redis, loginLimitKeys(username, clientIP)).Err()
}
