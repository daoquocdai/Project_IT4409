package passwordreset

import (
	"context"
	"strings"

	"github.com/redis/go-redis/v9"
)

// cleanupOTP deletes a reset challenge only if its owner still matches. The
// comparison and deletion are atomic with respect to concurrent Redis commands.
var cleanupOTP = redis.NewScript(`
if redis.call('TYPE',KEYS[1]).ok == 'hash' and redis.call('HGET',KEYS[1],'user') == ARGV[1] then
  return redis.call('DEL',KEYS[1],KEYS[2])
end
return 0`)

var cleanupToken = redis.NewScript(`
if redis.call('TYPE',KEYS[1]).ok ~= 'string' then return 0 end
local claim = redis.call('GET',KEYS[1])
if claim and string.sub(claim,1,string.len(ARGV[1])+1) == ARGV[1]..'|' then
  return redis.call('DEL',KEYS[1])
end
return 0`)

// CleanupUser removes reset OTPs and issued reset tokens owned by userID.
// It is safe to retry, including after only part of the scan succeeded. Redis
// errors are returned to the caller; a durable caller must retry until success.
// It deliberately does not delete registration challenges or rate-limit keys.
func CleanupUser(ctx context.Context, r *redis.Client, userID string) error {
	if userID == "" || strings.Contains(userID, "|") {
		return nil
	}
	for _, item := range []struct {
		pattern string
		script  *redis.Script
	}{
		{"reset:otp:*", cleanupOTP}, {"reset:token:*", cleanupToken},
	} {
		var cursor uint64
		for {
			keys, next, err := r.Scan(ctx, cursor, item.pattern, 200).Result()
			if err != nil {
				return err
			}
			for _, key := range keys {
				scriptKeys := []string{key}
				if item.pattern == "reset:otp:*" {
					scriptKeys = append(scriptKeys, "reset:cooldown:"+strings.TrimPrefix(key, "reset:otp:"))
				}
				if err = item.script.Run(ctx, r, scriptKeys, userID).Err(); err != nil {
					return err
				}
			}
			cursor = next
			if cursor == 0 {
				break
			}
		}
	}
	return nil
}
