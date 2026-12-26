package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"time"

	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/daoquocdai/chat-api/internal/module/user/service"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

type PasswordChangeEmailRepository interface {
	PasswordChangeEmail(context.Context, string) (string, error)
}
type PasswordChangeNotifier interface {
	SendPasswordChangeNotification(context.Context, string, time.Time) error
}

type PasswordChangeHandler struct {
	Changer         service.PasswordChanger
	EmailRepository PasswordChangeEmailRepository
	Notifier        PasswordChangeNotifier
	Redis           *redis.Client
}

var passwordChangeRate = redis.NewScript(`local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],3600) end;return n`)

func rateKey(kind, value string) string {
	sum := sha256.Sum256([]byte(value))
	return "password-change:rate:" + kind + ":" + hex.EncodeToString(sum[:])
}

// Change only accepts password-derived credentials, never raw passwords or user IDs.
func (h *PasswordChangeHandler) Change(c *gin.Context) {
	userID, ok := middleware.AuthenticatedUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8192)
	var request struct {
		CurrentCredential string                  `json:"current_credential"`
		NewCredential     string                  `json:"new_credential"`
		WrappedVaultKey   service.WrappedVaultKey `json:"wrapped_vault_key"`
	}
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil || decoder.Decode(new(any)) != io.EOF {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}
	ctx := c.Request.Context()
	for _, limit := range []struct {
		kind, value string
		max         int64
	}{{"user", userID, 10}, {"ip", c.ClientIP(), 60}} {
		count, err := passwordChangeRate.Run(ctx, h.Redis, []string{rateKey(limit.kind, limit.value)}).Int64()
		if err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "temporarily unavailable"})
			return
		}
		if count > limit.max {
			c.JSON(http.StatusTooManyRequests, gin.H{"error": "too many attempts"})
			return
		}
	}
	err := h.Changer.Change(ctx, userID, request.CurrentCredential, request.NewCredential, request.WrappedVaultKey)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrCurrentCredential):
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid current credential"})
		case errors.Is(err, service.ErrSameCredential), errors.Is(err, service.ErrInvalidWrappedVaultKey):
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid new credential or vault key"})
		case errors.Is(err, service.ErrPasswordChangeConflict):
			c.JSON(http.StatusConflict, gin.H{"error": "password changed concurrently"})
		default:
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "temporarily unavailable"})
		}
		return
	}
	// Password change has already committed. Email failure cannot undo it.
	if h.Notifier != nil && h.EmailRepository != nil {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			email, err := h.EmailRepository.PasswordChangeEmail(ctx, userID)
			if err != nil {
				log.Print("password change notification lookup failed")
				return
			}
			if email != "" && h.Notifier.SendPasswordChangeNotification(ctx, email, time.Now().UTC()) != nil {
				log.Print("password change notification failed")
			}
		}()
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
