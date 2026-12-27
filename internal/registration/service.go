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
	"log"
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
		h.sender = &gmailSender{clientID: email.ClientID, clientSecret: email.ClientSecret, refresh: email.RefreshToken, from: email.From, testURL: email.TestURL}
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

const emailsPerHour = 5

var countHourly = redis.NewScript(`local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],3600) end; return n`)

// rateKey counts the emails sent to one address for one purpose.
func rateKey(purpose, value string) string {
	sum := sha256.Sum256([]byte(value))
	return purpose + ":rate:" + hex.EncodeToString(sum[:])
}
func (h *Handler) allowed(ctx context.Context, email string) (bool, error) {
	n, err := countHourly.Run(ctx, h.redis, []string{rateKey("register", email)}).Int()
	return n <= emailsPerHour, err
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
	p := req.Registration
	username, err := model.NormalizeUsername(p.Username)
	if err != nil {
		c.JSON(400, gin.H{"error": model.ErrInvalidUsername.Error()})
		return
	}
	// The login form treats a Gmail address as an email, never as a username.
	if _, err = normalizeEmail(username); err == nil {
		c.JSON(400, gin.H{"error": "username cannot be a Gmail address"})
		return
	}
	// Report a taken name now. Existing names are already visible through
	// /auth/params, and waiting for a code that is never sent helps nobody.
	if checker, ok := h.repo.(interface {
		RegistrationAvailable(context.Context, string, string) (bool, error)
	}); ok {
		available, err := checker.RegistrationAvailable(c.Request.Context(), username, email)
		if err != nil {
			c.JSON(503, gin.H{"error": "verification unavailable"})
			return
		}
		if !available {
			c.JSON(409, gin.H{"error": model.ErrUsernameTaken.Error()})
			return
		}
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
	account, err := userservice.PrepareRegistration(p.Username, p.AuthCredential, p.KDF, p.PublicBundle, p.AccountVault)
	if err != nil {
		c.JSON(400, gin.H{"error": "invalid registration"})
		return
	}
	account.Email = email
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
	pipe.HSet(c.Request.Context(), key, "account", data, "otp", h.digest(id, code), "attempts", 0)
	pipe.Expire(c.Request.Context(), key, lifetime)
	if _, err = pipe.Exec(c.Request.Context()); err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	if err = h.sender.Send(c.Request.Context(), email, code); err != nil {
		log.Printf("registration email delivery failed: %v", err)
		h.redis.Del(c.Request.Context(), key)
		c.JSON(503, gin.H{"error": "could not send verification email"})
		return
	}
	c.JSON(202, gin.H{"verification_id": id, "expires_in": 300})
}

var verifyScript = redis.NewScript(`
if redis.call('EXISTS',KEYS[1]) == 0 then return nil end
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

// replaceCodeScript replaces the code without extending the original
// five-minute lifetime. The cooldown and hourly limit are checked first, so a
// refused request neither uses up the limit nor invalidates the code already sent.
var replaceCodeScript = redis.NewScript(`
if redis.call('EXISTS',KEYS[1]) == 0 then return 0 end
if redis.call('EXISTS',KEYS[2]) == 1 then return -1 end
if tonumber(redis.call('GET',KEYS[3]) or '0') >= tonumber(ARGV[2]) then return -2 end
if redis.call('INCR',KEYS[3]) == 1 then redis.call('EXPIRE',KEYS[3],3600) end
redis.call('SET',KEYS[2],'1','EX',60)
redis.call('HSET',KEYS[1],'otp',ARGV[1],'attempts',0); return 1`)

// replaceCode stores a fresh code for a pending challenge. It writes the HTTP
// error itself and returns false when no new code may be sent.
func (h *Handler) replaceCode(c *gin.Context, key, rate, id string, limit int) (string, bool) {
	code, err := randomCode()
	if err != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return "", false
	}
	result, err := replaceCodeScript.Run(c.Request.Context(), h.redis, []string{key, key + ":resend", rate}, h.digest(id, code), limit).Int()
	switch {
	case err != nil:
		c.JSON(503, gin.H{"error": "verification unavailable"})
	case result == 0:
		c.JSON(400, gin.H{"error": "verification expired"})
	case result == -1:
		c.JSON(429, gin.H{"error": "try again later"})
	case result == -2:
		c.JSON(429, gin.H{"error": "too many requests"})
	default:
		return code, true
	}
	return "", false
}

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
	if errors.Is(err, redis.Nil) {
		c.JSON(400, gin.H{"error": "verification expired"})
		return
	}
	var account model.AccountRegistration
	if err != nil || json.Unmarshal(raw, &account) != nil {
		c.JSON(503, gin.H{"error": "verification unavailable"})
		return
	}
	code, ok := h.replaceCode(c, key, rateKey("register", account.Email), req.ID, emailsPerHour)
	if !ok {
		return
	}
	if err = h.sender.Send(c.Request.Context(), account.Email, code); err != nil {
		log.Printf("registration email delivery failed: %v", err)
		// Nothing arrived, so let the user try again without waiting a minute.
		h.redis.Del(c.Request.Context(), key+":resend")
		c.JSON(503, gin.H{"error": "could not send verification email"})
		return
	}
	c.JSON(200, gin.H{"ok": true})
}

type gmailSender struct{ clientID, clientSecret, refresh, from, testURL string }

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

// sendLoginOTP mails the code that proves control of an address before its
// accounts are listed on the login page.
func (h *Handler) sendLoginOTP(ctx context.Context, to, code string) error {
	s, ok := h.sender.(*gmailSender)
	if !ok {
		return h.sender.Send(ctx, to, code)
	}
	return s.sendMessage(ctx, to, loginEmail(s.from, to, code))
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
	options := []option.ClientOption{}
	if s.testURL != "" {
		base := strings.TrimRight(s.testURL, "/")
		cfg.Endpoint = oauth2.Endpoint{TokenURL: base + "/token", AuthStyle: oauth2.AuthStyleInParams}
		options = append(options, option.WithEndpoint(base+"/"))
	}
	client := cfg.Client(ctx, &oauth2.Token{RefreshToken: s.refresh})
	client.Timeout = 15 * time.Second
	svc, err := gmail.NewService(ctx, append(options, option.WithHTTPClient(client))...)
	if err != nil {
		return err
	}
	_, err = svc.Users.Messages.Send("me", &gmail.Message{Raw: base64.RawURLEncoding.EncodeToString([]byte(msg))}).Context(ctx).Do()
	return err
}
