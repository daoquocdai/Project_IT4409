// Package passwordreset implements Gmail OTP based password reset.
package passwordreset

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

type Sender interface {
	SendPasswordResetOTP(context.Context, string, string) error
	MailReady() bool
}
type Handler struct {
	DB     *pgxpool.Pool
	Redis  *redis.Client
	Sender Sender
	Secret []byte
}

func token() (string, error) {
	b := make([]byte, 32)
	if _, e := rand.Read(b); e != nil {
		return "", e
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
func code() (string, error) {
	n, e := rand.Int(rand.Reader, big.NewInt(1000000))
	if e != nil {
		return "", e
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}
func (h *Handler) mac(v string) string {
	m := hmac.New(sha256.New, h.Secret)
	m.Write([]byte(v))
	return hex.EncodeToString(m.Sum(nil))
}
func (h *Handler) rate(ctx context.Context, key string, max int64) (bool, error) {
	n, e := redis.NewScript(`local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],3600) end; return n`).Run(ctx, h.Redis, []string{"reset:rate:" + h.mac(key)}).Int64()
	return n <= max, e
}
func validToken(s string) bool {
	b, e := base64.RawURLEncoding.DecodeString(s)
	return e == nil && len(b) == 32 && base64.RawURLEncoding.EncodeToString(b) == s
}
func input(c *gin.Context, v any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	if c.ShouldBindJSON(v) != nil {
		c.JSON(400, gin.H{"error": "invalid request"})
		return false
	}
	return true
}
func failure(c *gin.Context) { c.JSON(503, gin.H{"error": "service unavailable"}) }

// Start returns the same response for known and unknown Gmail addresses.
func (h *Handler) Start(c *gin.Context) {
	var req struct {
		Email    string `json:"email"`
		Username string `json:"username"`
	}
	if !input(c, &req) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	a, e := mail.ParseAddress(email)
	if e != nil || a.Address != email || !strings.HasSuffix(email, "@gmail.com") || len(email) > 254 {
		c.JSON(400, gin.H{"error": "invalid email"})
		return
	}
	username := ""
	if strings.TrimSpace(req.Username) != "" {
		username, e = model.NormalizeUsername(req.Username)
		if e != nil {
			c.JSON(400, gin.H{"error": "invalid request"})
			return
		}
	}
	if len(h.Secret) < 32 || h.Sender == nil || !h.Sender.MailReady() {
		failure(c)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	a1, e := h.rate(ctx, "email:"+email, 5)
	if e != nil {
		failure(c)
		return
	}
	a2, e := h.rate(ctx, "ip:"+c.ClientIP(), 30)
	if e != nil {
		failure(c)
		return
	}
	if !a1 || !a2 {
		c.JSON(429, gin.H{"error": "too many requests"})
		return
	}
	var user, previousHash string
	rows, e := h.DB.Query(ctx, `SELECT external_id::text,auth_credential_hash FROM users WHERE lower(email)=$1 AND ($2='' OR username=$2) AND email_verified_at IS NOT NULL AND NOT erased AND delete_after IS NULL ORDER BY external_id LIMIT 2`, email, username)
	if e != nil {
		failure(c)
		return
	}
	count := 0
	for rows.Next() {
		count++
		if e = rows.Scan(&user, &previousHash); e != nil {
			break
		}
	}
	if e == nil {
		e = rows.Err()
	}
	rows.Close()
	if e != nil {
		failure(c)
		return
	}
	if count != 1 {
		user = ""
		previousHash = ""
	}
	id, e := token()
	if e != nil {
		failure(c)
		return
	}
	otp, e := code()
	if e != nil {
		failure(c)
		return
	}
	key := "reset:otp:" + h.mac(id)
	pipe := h.Redis.TxPipeline()
	pipe.HSet(ctx, key, "user", user, "email", email, "previous_hash", previousHash, "otp", h.mac(id+":"+otp), "attempts", 0)
	pipe.Expire(ctx, key, 5*time.Minute)
	pipe.Set(ctx, "reset:cooldown:"+h.mac(id), "1", time.Minute)
	if _, e = pipe.Exec(ctx); e != nil {
		failure(c)
		return
	}
	if user != "" {
		var active bool
		if e = h.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE external_id=$1 AND auth_credential_hash=$2 AND NOT erased AND delete_after IS NULL)`, user, previousHash).Scan(&active); e != nil {
			_ = h.Redis.Del(ctx, key, "reset:cooldown:"+h.mac(id)).Err()
			failure(c)
			return
		}
		if !active {
			_ = h.Redis.Del(ctx, key, "reset:cooldown:"+h.mac(id)).Err()
			c.JSON(202, gin.H{"verification_id": id, "expires_in": 300})
			return
		}
		go func() {
			sendCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			if e := h.Sender.SendPasswordResetOTP(sendCtx, email, otp); e != nil {
				log.Printf("password reset email delivery failed: %v", e)
			}
		}()
	}
	c.JSON(202, gin.H{"verification_id": id, "expires_in": 300})
}

var verify = redis.NewScript(`if redis.call('EXISTS',KEYS[1])==0 then return nil end; local n=redis.call('HINCRBY',KEYS[1],'attempts',1); if n>5 then redis.call('DEL',KEYS[1]);return nil end; if redis.call('HGET',KEYS[1],'otp')~=ARGV[1] then return nil end; local user=redis.call('HGET',KEYS[1],'user');local previous=redis.call('HGET',KEYS[1],'previous_hash');redis.call('DEL',KEYS[1]);if user=='' or not previous or previous=='' then return nil end;redis.call('SET',KEYS[2],user..'|'..previous,'EX',600,'NX');return user`)

func (h *Handler) Verify(c *gin.Context) {
	var req struct {
		ID   string `json:"verification_id"`
		Code string `json:"code"`
	}
	if !input(c, &req) {
		return
	}
	if !validToken(req.ID) || len(req.Code) != 6 || strings.Trim(req.Code, "0123456789") != "" {
		c.JSON(400, gin.H{"error": "invalid or expired code"})
		return
	}
	reset, e := token()
	if e != nil {
		failure(c)
		return
	}
	ctx := c.Request.Context()
	user, e := verify.Run(ctx, h.Redis, []string{"reset:otp:" + h.mac(req.ID), "reset:token:" + h.mac(reset)}, h.mac(req.ID+":"+req.Code)).Text()
	if errors.Is(e, redis.Nil) {
		c.JSON(400, gin.H{"error": "invalid or expired code"})
		return
	}
	if e != nil {
		failure(c)
		return
	}
	var username string
	var kdf []byte
	e = h.DB.QueryRow(ctx, `SELECT username,kdf FROM users WHERE external_id=$1 AND NOT erased AND delete_after IS NULL`, user).Scan(&username, &kdf)
	if e != nil {
		h.Redis.Del(ctx, "reset:token:"+h.mac(reset))
		failure(c)
		return
	}
	c.JSON(200, gin.H{"reset_token": reset, "expires_in": 600, "username": username, "kdf": json.RawMessage(kdf)})
}

const resendsPerEmail = 5

// resend checks the cooldown and the hourly limit before replacing the code, so
// a refused request leaves the code that was already mailed usable. It returns
// 0 for an expired challenge, -1 during the cooldown and -2 over the limit.
var resend = redis.NewScript(`
if redis.call('EXISTS',KEYS[1])==0 then return 0 end
if redis.call('EXISTS',KEYS[2])==1 then return -1 end
if tonumber(redis.call('GET',KEYS[3]) or '0')>=tonumber(ARGV[2]) then return -2 end
if redis.call('INCR',KEYS[3])==1 then redis.call('EXPIRE',KEYS[3],3600) end
redis.call('SET',KEYS[2],'1','EX',60)
redis.call('HSET',KEYS[1],'otp',ARGV[1]);return 1`)

func (h *Handler) Resend(c *gin.Context) {
	var req struct {
		ID string `json:"verification_id"`
	}
	if !input(c, &req) {
		return
	}
	if !validToken(req.ID) {
		c.JSON(400, gin.H{"error": "invalid request"})
		return
	}
	ctx := c.Request.Context()
	ok, e := h.rate(ctx, "resend-ip:"+c.ClientIP(), 30)
	if e != nil {
		failure(c)
		return
	}
	if !ok {
		c.JSON(429, gin.H{"error": "too many requests"})
		return
	}
	otp, e := code()
	if e != nil {
		failure(c)
		return
	}
	key, cooldown := "reset:otp:"+h.mac(req.ID), "reset:cooldown:"+h.mac(req.ID)
	challenge, e := h.Redis.HMGet(ctx, key, "user", "email").Result()
	if e != nil || len(challenge) != 2 {
		failure(c)
		return
	}
	user, _ := challenge[0].(string)
	email, _ := challenge[1].(string)
	result, e := resend.Run(ctx, h.Redis, []string{key, cooldown, "reset:rate:" + h.mac("resend-email:"+email)}, h.mac(req.ID+":"+otp), resendsPerEmail).Int()
	if e != nil {
		failure(c)
		return
	}
	switch result {
	case 0:
		c.JSON(400, gin.H{"error": "invalid or expired code"})
		return
	case -1:
		c.JSON(429, gin.H{"error": "try again later"})
		return
	case -2:
		c.JSON(429, gin.H{"error": "too many requests"})
		return
	}
	if user != "" {
		var active bool
		if e = h.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE external_id=$1 AND lower(email)=$2 AND NOT erased AND delete_after IS NULL)`, user, email).Scan(&active); e != nil {
			failure(c)
			return
		}
		if !active {
			_ = h.Redis.Del(ctx, key, cooldown).Err()
			c.JSON(200, gin.H{"ok": true})
			return
		}
		go func() {
			sendCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			if e := h.Sender.SendPasswordResetOTP(sendCtx, email, otp); e != nil {
				log.Printf("password reset email delivery failed: %v", e)
			}
		}()
	}
	c.JSON(200, gin.H{"ok": true})
}
func (h *Handler) Reset(c *gin.Context) {
	var req struct {
		Token      string `json:"reset_token"`
		Credential string `json:"auth_credential"`
	}
	if !input(c, &req) {
		return
	}
	raw, e := base64.StdEncoding.Strict().DecodeString(req.Credential)
	if !validToken(req.Token) || e != nil || len(raw) != 32 || base64.StdEncoding.EncodeToString(raw) != req.Credential {
		c.JSON(400, gin.H{"error": "invalid request"})
		return
	}
	allowed, e := h.rate(c.Request.Context(), "reset-ip:"+c.ClientIP(), 100)
	if e != nil {
		failure(c)
		return
	}
	if !allowed {
		c.JSON(429, gin.H{"error": "too many requests"})
		return
	}
	hash, e := bcrypt.GenerateFromPassword([]byte(req.Credential), bcrypt.DefaultCost)
	if e != nil {
		failure(c)
		return
	}
	ctx := c.Request.Context()
	claim, e := h.Redis.GetDel(ctx, "reset:token:"+h.mac(req.Token)).Result()
	if errors.Is(e, redis.Nil) {
		c.JSON(400, gin.H{"error": "invalid or expired token"})
		return
	}
	if e != nil {
		failure(c)
		return
	}
	parts := strings.SplitN(claim, "|", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		c.JSON(400, gin.H{"error": "invalid or expired token"})
		return
	}
	result, e := h.DB.Exec(ctx, `UPDATE users SET auth_credential_hash=$1 WHERE external_id=$2 AND auth_credential_hash=$3 AND NOT erased AND delete_after IS NULL`, string(hash), parts[0], parts[1])
	if e != nil {
		failure(c)
		return
	}
	if result.RowsAffected() != 1 {
		c.JSON(400, gin.H{"error": "invalid or expired token"})
		return
	}
	c.JSON(200, gin.H{"ok": true})
}
