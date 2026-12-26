package social

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"

	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

var deleteRate = redis.NewScript(`local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],3600) end;return n`)

// Delete verifies the password-derived credential before erasing a user. The
// account row and conversation history remain as a tombstone for foreign keys.
func (h Handler) Delete(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var req struct {
		CurrentCredential string `json:"current_credential"`
	}
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&req) != nil || decoder.Decode(new(any)) != io.EOF {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}
	decoded, err := base64.StdEncoding.Strict().DecodeString(req.CurrentCredential)
	if err != nil || len(decoded) != 32 || base64.StdEncoding.EncodeToString(decoded) != req.CurrentCredential {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid current credential"})
		return
	}
	actor, _ := middleware.AuthenticatedUserID(c)
	ctx := c.Request.Context()
	if h.Redis == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "temporarily unavailable"})
		return
	}
	for _, limit := range []struct {
		scope, value string
		max          int64
	}{{"user", actor, 10}, {"ip", c.ClientIP(), 60}} {
		digest := sha256.Sum256([]byte(limit.value))
		key := fmt.Sprintf("account-delete:rate:%s:%x", limit.scope, digest)
		n, err := deleteRate.Run(ctx, h.Redis, []string{key}).Int64()
		if err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "temporarily unavailable"})
			return
		}
		if n > limit.max {
			c.JSON(http.StatusTooManyRequests, gin.H{"error": "too many attempts"})
			return
		}
	}
	var hash string
	err = h.Pool.QueryRow(ctx, `SELECT auth_credential_hash FROM users WHERE external_id=$1 AND NOT erased AND delete_after IS NULL`, actor).Scan(&hash)
	if err != nil {
		fail(c, err)
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.CurrentCredential)) != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid current credential"})
		return
	}
	err = pgx.BeginFunc(ctx, h.Pool, func(tx pgx.Tx) error {
		var id int64
		err := tx.QueryRow(ctx, `UPDATE users SET erased=true, delete_after=now(), auth_version=auth_version+1,
 username=' deleted '||external_id::text, auth_credential_hash='!', account_vault='{}', kdf='{}', public_bundle='{}',
 wrapped_vault_key=NULL, avatar=NULL, avatar_version=NULL, email=NULL, email_verified_at=NULL
 WHERE external_id=$1 AND auth_credential_hash=$2 AND NOT erased AND delete_after IS NULL RETURNING id`, actor, hash).Scan(&id)
		if err != nil {
			return err
		}
		for _, query := range []string{
			`DELETE FROM prekeys WHERE user_id=$1`,
			`DELETE FROM e2ee_epoch_backups WHERE user_id=$1`,
			`UPDATE participants SET nickname='' WHERE user_id=$1 AND nickname<>''`,
			`DELETE FROM contacts WHERE low_id=$1 OR high_id=$1`,
		} {
			if _, err = tx.Exec(ctx, query, id); err != nil {
				return err
			}
		}
		if _, err = tx.Exec(ctx, `INSERT INTO deleted_account_cleanup(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING`, actor); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `SELECT pg_notify('mini_hermes_account_revoked', $1)`, actor)
		if err != nil {
			return err
		}
		return nil
	})
	if err == pgx.ErrNoRows {
		c.JSON(http.StatusConflict, gin.H{"error": "account changed concurrently"})
		return
	}
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
