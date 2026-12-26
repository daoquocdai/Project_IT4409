// Package registration implements email verification before account creation.
package registration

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
	"math/big"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/daoquocdai/chat-api/config"
	"github.com/daoquocdai/chat-api/internal/module/user/dto"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	userservice "github.com/daoquocdai/chat-api/internal/module/user/service"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/redis/go-redis/v9"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
	"google.golang.org/api/gmail/v1"
	"google.golang.org/api/option"
)

const lifetime = 5 * time.Minute

type repository interface {
	CreateAccount(context.Context, model.AccountRegistration) (model.User, error)
}
type sender interface {
	Send(context.Context, string, string) error
}
type Handler struct {
	redis  *redis.Client
	repo   repository
	sender sender
	secret []byte
}

// MailReady reports whether the Gmail configuration can be used for sending.
func (h *Handler) MailReady() bool { return h.sender != nil }

// New leaves registration unavailable until all Gmail credentials and an independent OTP secret are configured.
func New(r *redis.Client, repo repository, email config.EmailConfig) *Handler {
	h := &Handler{redis: r, repo: repo, secret: []byte(email.OTPSecret)}
	if email.ClientID != "" && email.ClientSecret != "" && email.RefreshToken != "" && email.From != "" && len(h.secret) >= 32 {
		h.sender = &gmailSender{clientID: email.ClientID, clientSecret: email.ClientSecret, refresh: email.RefreshToken, from: email.From}
	}
	return h
}

func (h *Handler) digest(id, code string) string {
	m := hmac.New(sha256.New, h.secret)
	fmt.Fprintf(m, "%s:%s", id, code)
	return hex.EncodeToString(m.Sum(nil))
}
func randomID() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
func randomCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}
func normalizeEmail(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	a, err := mail.ParseAddress(raw)
	if err != nil || a.Address != raw || len(raw) > 254 || strings.ContainsAny(raw, "\r\n") {
		return "", errors.New("invalid email")
	}
	parts := strings.Split(raw, "@")
	if len(parts) != 2 || !strings.EqualFold(parts[1], "gmail.com") {
		return "", errors.New("gmail address required")
	}
	return strings.ToLower(raw), nil
}
func (h *Handler) allowed(ctx context.Context, email string) (bool, error) {
	sum := sha256.Sum256([]byte(email))
	key := "register:rate:" + hex.EncodeToString(sum[:])
	n, err := redis.NewScript(`local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],3600) end; return n`).Run(ctx, h.redis, []string{key}).Int()
	return n <= 5, err
}
func (h *Handler) Start(c *gin.Context) {
	if h.sender == nil {
		c.JSON(503, gin.H{"error": "email verification is not configured"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 128*1024)
	var req struct {
		Email        string              `json:"email"`
		Registration dto.RegisterRequest `json:"registration"`
	}
	if c.ShouldBindJSON(&req) != nil {
		c.JSON(400, gin.H{"error": "invalid registration"})
		return
	}
	email, err := normalizeEmail(req.Email)
	if err != nil {
		c.JSON(400, gin.H{"error": "invalid Gmail address"})
		return
	}
	ok, err := h.allowed(c.Request.Context(), email)
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	if !ok {
		c.JSON(429, gin.H{"error": "too many requests"})
		return
	}
	p := req.Registration
	account, err := userservice.PrepareRegistration(p.Username, p.AuthCredential, p.KDF, p.PublicBundle, p.AccountVault)
	if err != nil {
		c.JSON(400, gin.H{"error": "invalid registration"})
		return
	}
	account.Email = email
	available := true
	if checker, ok := h.repo.(interface {
		RegistrationAvailable(context.Context, string, string) (bool, error)
	}); ok {
		available, err = checker.RegistrationAvailable(c.Request.Context(), account.Username, account.Email)
		if err != nil {
			c.JSON(503, gin.H{"error": "verification unavailable"})
			return
		}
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
	data, err := json.Marshal(account)
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	key := "register:pending:" + id
	pipe := h.redis.TxPipeline()
	pipe.HSet(c.Request.Context(), key, "account", data, "otp", h.digest(id, code), "attempts", 0, "eligible", available)
	pipe.Expire(c.Request.Context(), key, lifetime)
	if _, err = pipe.Exec(c.Request.Context()); err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	if available {
		if err = h.sender.Send(c.Request.Context(), email, code); err != nil {
			h.redis.Del(c.Request.Context(), key)
			c.JSON(503, gin.H{"error": "could not send verification email"})
			return
		}
	}
	c.JSON(202, gin.H{"verification_id": id, "expires_in": 300})
}

var verifyScript = redis.NewScript(`
if redis.call('EXISTS',KEYS[1]) == 0 then return nil end
if redis.call('HGET',KEYS[1],'eligible') == 'false' or redis.call('HGET',KEYS[1],'eligible') == '0' then return nil end
local attempts=redis.call('HINCRBY',KEYS[1],'attempts',1)
if attempts > 5 then redis.call('DEL',KEYS[1]); return nil end
if redis.call('HGET',KEYS[1],'otp') ~= ARGV[1] then return nil end
local account=redis.call('HGET',KEYS[1],'account'); redis.call('DEL',KEYS[1]); return account`)

func validID(id string) bool {
	b, err := base64.RawURLEncoding.DecodeString(id)
	return err == nil && len(b) == 32
}
func (h *Handler) Verify(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	var req struct {
		ID   string `json:"verification_id"`
		Code string `json:"code"`
	}
	if c.ShouldBindJSON(&req) != nil || !validID(req.ID) || len(req.Code) != 6 || strings.Trim(req.Code, "0123456789") != "" {
		c.JSON(400, gin.H{"error": "invalid verification"})
		return
	}
	data, err := verifyScript.Run(c.Request.Context(), h.redis, []string{"register:pending:" + req.ID}, h.digest(req.ID, req.Code)).Text()
	if errors.Is(err, redis.Nil) {
		c.JSON(400, gin.H{"error": "invalid or expired code"})
		return
	}
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	var account model.AccountRegistration
	if json.Unmarshal([]byte(data), &account) != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	user, err := h.repo.CreateAccount(c.Request.Context(), account)
	if err != nil {
		var dbErr *pgconn.PgError
		if errors.Is(err, model.ErrUsernameTaken) || (errors.As(err, &dbErr) && dbErr.Code == "23505") {
			c.JSON(409, gin.H{"error": "account could not be created; restart registration"})
		} else {
			c.JSON(503, gin.H{"error": "account creation unavailable; restart registration"})
		}
		return
	}
	c.JSON(201, dto.ToUserResponse(user))
}

// Resend replaces the code without extending the original five-minute lifetime.
var resendScript = redis.NewScript(`
if redis.call('EXISTS',KEYS[1]) == 0 then return 0 end
if redis.call('SET',KEYS[2],'1','NX','EX',60) == false then return -1 end
redis.call('HSET',KEYS[1],'otp',ARGV[1],'attempts',0); return 1`)

func (h *Handler) Resend(c *gin.Context) {
	if h.sender == nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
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
	key := "register:pending:" + req.ID
	raw, err := h.redis.HGet(c.Request.Context(), key, "account").Bytes()
	if err != nil {
		c.JSON(400, gin.H{"error": "verification expired"})
		return
	}
	var account model.AccountRegistration
	if json.Unmarshal(raw, &account) != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	ok, err := h.allowed(c.Request.Context(), account.Email)
	if err != nil || !ok {
		c.JSON(429, gin.H{"error": "too many requests"})
		return
	}
	code, err := randomCode()
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	result, err := resendScript.Run(c.Request.Context(), h.redis, []string{key, key + ":resend"}, h.digest(req.ID, code)).Int()
	if err != nil || result != 1 {
		c.JSON(429, gin.H{"error": "try again later"})
		return
	}
	eligible, err := h.redis.HGet(c.Request.Context(), key, "eligible").Result()
	if err != nil && !errors.Is(err, redis.Nil) {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	if eligible == "false" || eligible == "0" {
		c.JSON(200, gin.H{"ok": true})
		return
	}
	if h.sender.Send(c.Request.Context(), account.Email, code) != nil {
		c.JSON(503, gin.H{"error": "could not send verification email"})
		return
	}
	c.JSON(200, gin.H{"ok": true})
}

type gmailSender struct{ clientID, clientSecret, refresh, from string }

func (s *gmailSender) Send(ctx context.Context, to, code string) error {
	return s.sendMessage(ctx, to, verificationEmail(s.from, to, code))
}

// SendPasswordResetOTP reuses the configured Gmail sender for a distinct reset email.
// Callers must implement their own OTP lifetime, rate limiting and account checks.
func (h *Handler) SendPasswordResetOTP(ctx context.Context, to, code string) error {
	if len(code) != 6 || strings.Trim(code, "0123456789") != "" {
		return errors.New("invalid verification code")
	}
	s, ok := h.sender.(*gmailSender)
	if !ok {
		return errors.New("email verification is not configured")
	}
	return s.sendMessage(ctx, to, passwordResetEmail(s.from, to, code))
}

// SendPasswordChangeNotification sends no password or credential to the recipient.
func (h *Handler) SendPasswordChangeNotification(ctx context.Context, to string, changedAt time.Time) error {
	s, ok := h.sender.(*gmailSender)
	if !ok {
		return errors.New("email verification is not configured")
	}
	return s.sendMessage(ctx, to, passwordChangeEmail(s.from, to, changedAt))
}

func (s *gmailSender) sendMessage(ctx context.Context, to, msg string) error {
	if _, err := normalizeEmail(to); err != nil {
		return err
	}
	from, err := mail.ParseAddress(s.from)
	if err != nil || from.Address != s.from {
		return errors.New("invalid sender")
	}
	cfg := oauth2.Config{ClientID: s.clientID, ClientSecret: s.clientSecret, Endpoint: google.Endpoint, Scopes: []string{gmail.GmailSendScope}}
	client := cfg.Client(ctx, &oauth2.Token{RefreshToken: s.refresh})
	client.Timeout = 15 * time.Second
	svc, err := gmail.NewService(ctx, option.WithHTTPClient(client))
	if err != nil {
		return err
	}
	_, err = svc.Users.Messages.Send("me", &gmail.Message{Raw: base64.RawURLEncoding.EncodeToString([]byte(msg))}).Context(ctx).Do()
	return err
}
