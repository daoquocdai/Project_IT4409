package registration

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

type advisoryRepository interface {
	RegistrationProfiles(context.Context, string) ([]model.AuthParams, error)
	RegistrationPasswordMatches(context.Context, string, map[string]string) (bool, error)
}

// The OTP stays usable for the final registration step. Invalid attempts are
// counted atomically; profile access itself is rate limited separately.
var advisoryOTP = redis.NewScript(`
if redis.call('EXISTS',KEYS[1]) == 0 then return nil end
local eligible=redis.call('HGET',KEYS[1],'eligible')
if eligible=='false' or eligible=='0' then return nil end
if redis.call('HGET',KEYS[1],'otp') ~= ARGV[1] then
  local attempts=redis.call('HINCRBY',KEYS[1],'attempts',1)
  if attempts>=5 then redis.call('DEL',KEYS[1]) end
  return nil
end
return redis.call('HGET',KEYS[1],'account')`)

var advisoryRate = redis.NewScript(`local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],300) end;return n`)

type advisoryRequest struct {
	ID         string            `json:"verification_id"`
	Code       string            `json:"code"`
	Candidates map[string]string `json:"candidates"`
}

func (h *Handler) advisoryAccount(c *gin.Context, req advisoryRequest) (model.AccountRegistration, bool) {
	var account model.AccountRegistration
	if !validID(req.ID) || len(req.Code) != 6 || strings.Trim(req.Code, "0123456789") != "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid verification"})
		return account, false
	}
	ctx := c.Request.Context()
	n, err := advisoryRate.Run(ctx, h.redis, []string{"register:advisory:" + req.ID}).Int64()
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return account, false
	}
	if n > 10 {
		c.JSON(429, gin.H{"error": "too many requests"})
		return account, false
	}
	raw, err := advisoryOTP.Run(ctx, h.redis, []string{"register:pending:" + req.ID}, h.digest(req.ID, req.Code)).Text()
	if errors.Is(err, redis.Nil) {
		c.JSON(400, gin.H{"error": "invalid or expired code"})
		return account, false
	}
	if err != nil || json.Unmarshal([]byte(raw), &account) != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return account, false
	}
	return account, true
}

func (h *Handler) Profiles(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var req advisoryRequest
	if c.ShouldBindJSON(&req) != nil {
		c.JSON(400, gin.H{"error": "invalid request"})
		return
	}
	account, ok := h.advisoryAccount(c, req)
	if !ok {
		return
	}
	repo, ok := h.repo.(advisoryRepository)
	if !ok {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	profiles, err := repo.RegistrationProfiles(c.Request.Context(), account.Email)
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	c.JSON(200, gin.H{"profiles": profiles})
}

func (h *Handler) CheckPassword(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16384)
	var req advisoryRequest
	if c.ShouldBindJSON(&req) != nil || len(req.Candidates) > 50 {
		c.JSON(400, gin.H{"error": "invalid request"})
		return
	}
	account, ok := h.advisoryAccount(c, req)
	if !ok {
		return
	}
	for username, value := range req.Candidates {
		decoded, err := base64.StdEncoding.Strict().DecodeString(value)
		if _, errName := model.NormalizeUsername(username); errName != nil || err != nil || len(decoded) != 32 || base64.StdEncoding.EncodeToString(decoded) != value {
			c.JSON(400, gin.H{"error": "invalid request"})
			return
		}
	}
	repo, ok := h.repo.(advisoryRepository)
	if !ok {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	matched, err := repo.RegistrationPasswordMatches(c.Request.Context(), account.Email, req.Candidates)
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	c.JSON(200, gin.H{"duplicate": matched})
}
