// Package session manages browser logins: the session cookie, revocation on
// logout and the limit on failed logins.
package session

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Store keeps revoked logins in PostgreSQL so a restart cannot bring one back.
type Store struct{ Pool *pgxpool.Pool }

// Active reports whether the account is usable and this login was not revoked.
func (s Store) Active(ctx context.Context, userID, sessionID string) (bool, error) {
	var active bool
	err := s.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT FROM users WHERE external_id=$1::uuid AND delete_after IS NULL)
 AND NOT EXISTS(SELECT FROM revoked_sessions WHERE id=$2::uuid)`, userID, sessionID).Scan(&active)
	return active, err
}

// Revoke is idempotent. Rows are only needed until the token would expire anyway.
func (s Store) Revoke(ctx context.Context, sessionID string, expiresAt time.Time) error {
	if _, err := s.Pool.Exec(ctx, `INSERT INTO revoked_sessions(id,expires_at) VALUES($1::uuid,$2) ON CONFLICT DO NOTHING`, sessionID, expiresAt); err != nil {
		return err
	}
	// The margin covers clock differences between the API and the database.
	if _, err := s.Pool.Exec(ctx, `DELETE FROM revoked_sessions WHERE expires_at<now()-interval '1 hour'`); err != nil {
		log.Printf("remove expired revoked sessions: %v", err)
	}
	return nil
}

type revoker interface {
	Active(ctx context.Context, userID, sessionID string) (bool, error)
	Revoke(ctx context.Context, sessionID string, expiresAt time.Time) error
}

type Handler struct {
	store    revoker
	tokens   middleware.TokenVerifier
	secure   bool
	lifetime time.Duration
}

// NewHandler marks the cookie Secure when the site is served over HTTPS.
func NewHandler(store revoker, tokens middleware.TokenVerifier, secure bool, lifetime time.Duration) *Handler {
	return &Handler{store: store, tokens: tokens, secure: secure, lifetime: lifetime}
}

// Guard rejects revoked logins and unusable accounts after the token is verified.
func (h *Handler) Guard(c *gin.Context) {
	session, ok := middleware.AuthenticatedSession(c)
	if !ok {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	active, err := h.store.Active(c.Request.Context(), session.UserID, session.ID)
	if err != nil {
		log.Printf("check session: %v", err)
		c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "internal server error"})
		return
	}
	if !active {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
	}
}

// Start stores the access token in the browser until it expires.
func (h *Handler) Start(c *gin.Context, accessToken string) {
	h.setCookie(c, accessToken, int(h.lifetime/time.Second))
}

// Logout works with an expired or already revoked token too: the browser must
// always be able to drop its cookie.
func (h *Handler) Logout(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	session, err := h.tokens.Verify(middleware.AccessToken(c))
	if expected := c.GetHeader(middleware.SessionUserHeader); err == nil && expected != "" && expected != session.UserID {
		// Another account has logged in since this tab was opened. Leave it alone.
		c.Status(http.StatusNoContent)
		return
	}
	h.setCookie(c, "", -1)
	if err == nil {
		if err := h.store.Revoke(c.Request.Context(), session.ID, session.ExpiresAt); err != nil {
			log.Printf("revoke session: %v", err)
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "logout was not confirmed"})
			return
		}
	}
	c.Status(http.StatusNoContent)
}

func (h *Handler) setCookie(c *gin.Context, value string, maxAge int) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name: middleware.SessionCookie, Value: value, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: h.secure, SameSite: http.SameSiteStrictMode,
	})
}
