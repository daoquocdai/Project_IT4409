package handler

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/module/user/dto"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/gin-gonic/gin"
)

type UserService interface {
	Register(ctx context.Context, username, authCredential string, kdf e2ee.KDFProfile, publicBundle e2ee.UploadRequest, accountVault e2ee.EncryptedRecord) (model.User, error)
	Login(ctx context.Context, username, authCredential string) (model.LoginResult, error)
	AuthParams(ctx context.Context, username string) (model.AuthParams, error)
	List(ctx context.Context) ([]model.User, error)
}

type LoginLimiter interface {
	Attempt(ctx context.Context, address, username string) (time.Duration, error)
	Succeeded(ctx context.Context, address, username string) error
}

type Handler struct {
	service   UserService
	Directory gin.HandlerFunc
	// Limiter bounds failed logins; nil disables the limit.
	Limiter LoginLimiter
	// StartSession gives a browser its session cookie.
	StartSession func(c *gin.Context, accessToken string)
}

func New(service UserService) *Handler {
	return &Handler{service: service}
}

func (h *Handler) Register(c *gin.Context) {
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

func (h *Handler) Login(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var request dto.LoginRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}

	// Count under the stored spelling, or each spelling would get its own attempts.
	username, nameErr := model.NormalizeUsername(request.Username)
	limited := h.Limiter != nil && nameErr == nil
	if limited {
		wait, err := h.Limiter.Attempt(c.Request.Context(), c.ClientIP(), username)
		if err != nil {
			// Redis being down must not lock everyone out of their account.
			log.Printf("login limiter: %v", err)
		} else if wait > 0 {
			c.Header("Retry-After", strconv.Itoa(int((wait+time.Second-1)/time.Second)))
			c.JSON(http.StatusTooManyRequests, gin.H{"error": "too many login attempts"})
			return
		}
	}

	result, err := h.service.Login(c.Request.Context(), request.Username, request.AuthCredential)
	if err != nil {
		writeError(c, err)
		return
	}
	if limited {
		if err := h.Limiter.Succeeded(c.Request.Context(), c.ClientIP(), username); err != nil {
			log.Printf("login limiter: %v", err)
		}
	}
	if h.StartSession != nil {
		h.StartSession(c, result.AccessToken)
	}

	c.JSON(http.StatusOK, dto.TokenResponse{
		AccessToken: result.AccessToken,
		TokenType:   "Bearer",
		UserID:      result.UserID,
	})
}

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
