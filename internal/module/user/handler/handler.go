package handler

import (
	"context"
	"errors"
	"log"
	"net/http"

	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/module/user/dto"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
)

// UserService defines the application service contract consumed by HTTP handlers.
type UserService interface {
	Register(ctx context.Context, username, authCredential string, kdf e2ee.KDFProfile, publicBundle e2ee.UploadRequest, accountVault e2ee.EncryptedRecord) (model.User, error)
	Login(ctx context.Context, username, authCredential string) (model.LoginResult, error)
	AuthParams(ctx context.Context, username string) (model.AuthParams, error)
	List(ctx context.Context) ([]model.User, error)
}

// Handler serves HTTP endpoints for user registration, login, auth params, and user listing.
type Handler struct {
	service       UserService
	Directory     gin.HandlerFunc
	RegisterEmail gin.HandlerFunc
	Limiter       *LoginLimiter
}

// New constructs a user HTTP Handler backed by the provided UserService.
func New(service UserService) *Handler {
	return &Handler{service: service}
}

// Register handles POST /auth/register with a bounded body size and no-store cache headers.
func (h *Handler) Register(c *gin.Context) {
	if h.RegisterEmail != nil {
		h.RegisterEmail(c)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 128*1024)
	var request dto.RegisterRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}

	user, err := h.service.Register(c.Request.Context(), request.Username, request.AuthCredential, request.KDF, request.PublicBundle, request.AccountVault)
	if err != nil {
		writeError(c, err)
		return
	}

	c.JSON(http.StatusCreated, dto.ToUserResponse(user))
}

// Login handles POST /auth/login, returning a Bearer JWT token on valid credentials.
func (h *Handler) Login(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var request dto.LoginRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}

	if h.Limiter != nil {
		allowed, err := h.Limiter.Reserve(c.Request.Context(), request.Username, c.ClientIP())
		if err != nil {
			log.Printf("login limiter: %v", err)
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "temporarily unavailable"})
			return
		}
		if !allowed {
			c.JSON(http.StatusTooManyRequests, gin.H{"error": "too many login attempts"})
			return
		}
	}

	result, err := h.service.Login(c.Request.Context(), request.Username, request.AuthCredential)
	if err != nil {
		writeError(c, err)
		return
	}
	if h.Limiter != nil {
		if err := h.Limiter.Succeeded(c.Request.Context(), request.Username, c.ClientIP()); err != nil {
			log.Printf("login limiter: %v", err)
		}
	}

	c.JSON(http.StatusOK, dto.TokenResponse{
		AccessToken:     result.AccessToken,
		TokenType:       "Bearer",
		UserID:          result.UserID,
		WrappedVaultKey: result.WrappedVaultKey,
	})
}

// AuthParams handles GET /auth/params?username=... so clients can fetch KDF settings.
func (h *Handler) AuthParams(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	values, present := c.Request.URL.Query()["username"]
	if !present || len(values) != 1 {
		writeError(c, model.ErrInvalidUsername)
		return
	}
	params, err := h.service.AuthParams(c.Request.Context(), values[0])
	if err != nil {
		writeError(c, err)
		return
	}
	c.JSON(http.StatusOK, params)
}

// List handles GET /users and returns public user summaries for authenticated callers.
func (h *Handler) List(c *gin.Context) {
	if h.Directory != nil {
		h.Directory(c)
		return
	}
	users, err := h.service.List(c.Request.Context())
	if err != nil {
		writeError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToUserSummaryResponses(users))
}

// writeError maps domain user errors to their corresponding HTTP status codes.
func writeError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrInvalidUsername),
		errors.Is(err, model.ErrInvalidUserID),
		errors.Is(err, model.ErrInvalidAuthCredential),
		errors.Is(err, model.ErrInvalidAccountData):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})

	case errors.Is(err, model.ErrUsernameTaken):
		c.JSON(http.StatusConflict, gin.H{"error": model.ErrUsernameTaken.Error()})

	case errors.Is(err, model.ErrUserNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": model.ErrUserNotFound.Error()})

	case errors.Is(err, model.ErrInvalidCredentials):
		c.JSON(http.StatusUnauthorized, gin.H{"error": model.ErrInvalidCredentials.Error()})

	default:
		log.Printf("user handler: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal server error"})
	}
}
