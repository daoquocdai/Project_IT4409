package registration

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

// Signing in with a Gmail address happens in two steps. The browser derives the
// login credential from the username, so it must first learn which accounts use
// the address. That list is revealed only to someone who can read the mailbox;
// the password is still checked by POST /auth/login afterwards.
const (
	loginEmailsPerHour = 10
	loginStartsPerIP   = 100
)

var loginOTP = redis.NewScript(`
if redis.call('EXISTS',KEYS[1]) == 0 then return nil end
local attempts=redis.call('HINCRBY',KEYS[1],'attempts',1)
if attempts > 5 then redis.call('DEL',KEYS[1]); return nil end
if redis.call('HGET',KEYS[1],'otp') ~= ARGV[1] then return nil end
local email=redis.call('HGET',KEYS[1],'email'); redis.call('DEL',KEYS[1]); return email`)

func loginKey(id string) string { return "login:pending:" + id }

// StartLogin answers identically for known and unknown Gmail addresses.
func (h *Handler) StartLogin(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if h.sender == nil {
		c.JSON(503, gin.H{"error": "email verification is not configured"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var req struct {
		Email string `json:"email"`
	}
	if c.ShouldBindJSON(&req) != nil {
		c.JSON(400, gin.H{"error": "invalid request"})
		return
	}
	email, err := normalizeEmail(req.Email)
	if err != nil {
		c.JSON(400, gin.H{"error": "invalid Gmail address"})
		return
	}
	repo, ok := h.repo.(advisoryRepository)
	if !ok {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	ctx := c.Request.Context()
	for _, limit := range []struct {
		key string
		max int64
	}{{rateKey("login", email), loginEmailsPerHour}, {rateKey("login-ip", c.ClientIP()), loginStartsPerIP}} {
		n, err := countHourly.Run(ctx, h.redis, []string{limit.key}).Int64()
		if err != nil {
			c.JSON(503, gin.H{"error": "verification unavailable"})
			return
		}
		if n > limit.max {
			c.JSON(429, gin.H{"error": "too many requests"})
			return
		}
	}
	accounts, err := repo.RegistrationProfiles(ctx, email)
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	id, err := randomID()
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	code, err := randomCode()
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	known := "0"
	if len(accounts) > 0 {
		known = "1"
	}
	key := loginKey(id)
	pipe := h.redis.TxPipeline()
	pipe.HSet(ctx, key, "email", email, "otp", h.digest(id, code), "attempts", 0, "known", known)
	pipe.Expire(ctx, key, lifetime)
	pipe.Set(ctx, key+":resend", "1", time.Minute)
	if _, err = pipe.Exec(ctx); err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	if known == "1" {
		h.deliverLoginOTP(email, code)
	}
	c.JSON(202, gin.H{"verification_id": id, "expires_in": int(lifetime.Seconds())})
}

// deliverLoginOTP sends in the background so response time does not reveal
// whether the address belongs to an account.
func (h *Handler) deliverLoginOTP(email, code string) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := h.sendLoginOTP(ctx, email, code); err != nil {
			log.Printf("login email delivery failed: %v", err)
		}
	}()
}

// ResendLogin replaces the code within the original five-minute lifetime.
func (h *Handler) ResendLogin(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if h.sender == nil {
		c.JSON(503, gin.H{"error": "email verification is not configured"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	var req struct {
		ID string `json:"verification_id"`
	}
	if c.ShouldBindJSON(&req) != nil || !validID(req.ID) {
		c.JSON(400, gin.H{"error": "invalid verification"})
		return
	}
	key := loginKey(req.ID)
	challenge, err := h.redis.HGetAll(c.Request.Context(), key).Result()
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	if challenge["email"] == "" {
		c.JSON(400, gin.H{"error": "verification expired"})
		return
	}
	code, ok := h.replaceCode(c, key, rateKey("login", challenge["email"]), req.ID, loginEmailsPerHour)
	if !ok {
		return
	}
	if challenge["known"] == "1" {
		h.deliverLoginOTP(challenge["email"], code)
	}
	c.JSON(200, gin.H{"ok": true})
}

// VerifyLogin consumes the code and lists the accounts that use the address.
// It grants no session: the caller still needs the password of an account.
func (h *Handler) VerifyLogin(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	var req struct {
		ID   string `json:"verification_id"`
		Code string `json:"code"`
	}
	if c.ShouldBindJSON(&req) != nil || !validID(req.ID) || len(req.Code) != 6 || strings.Trim(req.Code, "0123456789") != "" {
		c.JSON(400, gin.H{"error": "invalid verification"})
		return
	}
	repo, ok := h.repo.(advisoryRepository)
	if !ok {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	ctx := c.Request.Context()
	email, err := loginOTP.Run(ctx, h.redis, []string{loginKey(req.ID)}, h.digest(req.ID, req.Code)).Text()
	if errors.Is(err, redis.Nil) {
		c.JSON(400, gin.H{"error": "invalid or expired code"})
		return
	}
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	accounts, err := repo.RegistrationProfiles(ctx, email)
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	c.JSON(200, gin.H{"accounts": accounts})
}
