package social

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"slices"
	"time"

	"github.com/daoquocdai/chat-api/internal/middleware"
	messagemodel "github.com/daoquocdai/chat-api/internal/module/message/model"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

// DeletionHooks connect account deletion to the modules that own groups, calls
// and realtime events. Those modules import this package, so main wires them.
type DeletionHooks struct {
	// LeaveGroups runs inside the deletion transaction.
	LeaveGroups func(ctx context.Context, tx pgx.Tx, user string) ([]messagemodel.Message, error)
	// The remaining hooks run after commit and cannot undo the deletion.
	Publish  func(context.Context, messagemodel.Message) error
	HangUp   func(ctx context.Context, user string) error
	Audience func(ctx context.Context, user string) []string
	Notify   func(ctx context.Context, users []string)
}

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
	// Contacts disappear with the account, so remember who has to be told.
	var audience []string
	if h.Deletion.Audience != nil {
		audience = h.Deletion.Audience(ctx, actor)
	}
	var departures []messagemodel.Message
	leaveGroups := func(tx pgx.Tx) error {
		if h.Deletion.LeaveGroups == nil {
			return nil
		}
		messages, err := h.Deletion.LeaveGroups(ctx, tx, actor)
		departures = append(departures, messages...)
		return err
	}
	err = pgx.BeginFunc(ctx, h.Pool, func(tx pgx.Tx) error {
		// Group changes lock the group before the account; use the same order.
		if err := leaveGroups(tx); err != nil {
			return err
		}
		var id int64
		err := tx.QueryRow(ctx, `UPDATE users SET erased=true, delete_after=now(), auth_version=auth_version+1,
 username=' deleted '||external_id::text, auth_credential_hash='!', account_vault='{}', kdf='{}', public_bundle='{}',
 wrapped_vault_key=NULL, avatar=NULL, avatar_version=NULL, email=NULL, email_verified_at=NULL
 WHERE external_id=$1 AND auth_credential_hash=$2 AND NOT erased AND delete_after IS NULL RETURNING id`, actor, hash).Scan(&id)
		if err != nil {
			return err
		}
		// The account row is now locked, so no new membership can appear. This
		// catches a group joined since the first pass.
		if err = leaveGroups(tx); err != nil {
			return err
		}
		for _, query := range []string{
			`DELETE FROM prekeys WHERE user_id=$1`,
			`DELETE FROM e2ee_epoch_backups WHERE user_id=$1`,
			`UPDATE participants SET nickname='' WHERE user_id=$1 AND nickname<>''`,
			`DELETE FROM contacts WHERE low_id=$1 OR high_id=$1`,
			`DELETE FROM saved_messages WHERE user_id=$1`,
			`DELETE FROM muted_threads WHERE user_id=$1`,
			`DELETE FROM thread_preferences WHERE user_id=$1`,
			`DELETE FROM thread_clearances WHERE user_id=$1`,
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
	h.announceDeletion(ctx, actor, audience, departures)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// announceDeletion updates other people's screens. The account is already gone,
// so a failure is logged and those screens catch up on their next refresh.
func (h Handler) announceDeletion(ctx context.Context, actor string, audience []string, departures []messagemodel.Message) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	if h.Deletion.HangUp != nil {
		if err := h.Deletion.HangUp(ctx, actor); err != nil {
			log.Printf("end call of deleted account: %v", err)
		}
	}
	if h.Deletion.Publish != nil {
		for _, message := range departures {
			if err := h.Deletion.Publish(ctx, message); err != nil {
				log.Printf("announce group departure: %v", err)
			}
		}
	}
	if h.Deletion.Notify != nil {
		h.Deletion.Notify(ctx, slices.DeleteFunc(audience, func(user string) bool { return user == actor }))
	}
}
