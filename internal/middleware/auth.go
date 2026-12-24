package middleware

import (
	"net/http"
	"strings"

	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/gin-gonic/gin"
)

const (
	AuthenticatedUserIDKey  = "authenticated_user_id"
	authenticatedSessionKey = "authenticated_session"

	// SessionCookie carries the access token of a browser login. It is HttpOnly:
	// page scripts never read it.
	SessionCookie = "mini_hermes_session"
	// SessionUserHeader names the account a browser tab is showing. All tabs share
	// one cookie, so a tab left open after another account logs in must not act as
	// that account.
	SessionUserHeader = "X-Session-User"
)

type TokenVerifier interface {
	Verify(token string) (token.Session, error)
}

func RequireAuthentication(verifier TokenVerifier, guards ...gin.HandlerFunc) gin.HandlerFunc {
	return func(c *gin.Context) {
		session, err := verifier.Verify(AccessToken(c))
		if err != nil {
			abortUnauthorized(c)
			return
		}
		if expected := c.GetHeader(SessionUserHeader); expected != "" && expected != session.UserID {
			abortUnauthorized(c)
			return
		}

		c.Set(AuthenticatedUserIDKey, session.UserID)
		c.Set(authenticatedSessionKey, session)
		for _, guard := range guards {
			guard(c)
			if c.IsAborted() {
				return
			}
		}
		c.Next()
	}
}

// AccessToken prefers an explicit Bearer header (API clients) over the browser
// cookie. A malformed header is not replaced by the cookie.
func AccessToken(c *gin.Context) string {
	if header := c.GetHeader("Authorization"); header != "" {
		value := strings.Fields(header)
		if len(value) != 2 || !strings.EqualFold(value[0], "Bearer") {
			return ""
		}
		return value[1]
	}
	value, err := c.Cookie(SessionCookie)
	if err != nil {
		return ""
	}
	return value
}

func AuthenticatedUserID(c *gin.Context) (string, bool) {
	userID, ok := c.Get(AuthenticatedUserIDKey)
	if !ok {
		return "", false
	}

	value, ok := userID.(string)
	return value, ok
}

// AuthenticatedSession returns the login that authorized this request.
func AuthenticatedSession(c *gin.Context) (token.Session, bool) {
	value, ok := c.Get(authenticatedSessionKey)
	if !ok {
		return token.Session{}, false
	}
	session, ok := value.(token.Session)
	return session, ok
}

// RejectCrossOrigin stops other sites from using the session cookie or logging a
// visitor in. Requests without browser origin headers (API clients) are unaffected.
func RejectCrossOrigin() gin.HandlerFunc {
	protection := http.NewCrossOriginProtection()
	return func(c *gin.Context) {
		if err := protection.Check(c.Request); err != nil {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "cross-origin request rejected"})
			return
		}
		c.Next()
	}
}

func abortUnauthorized(c *gin.Context) {
	c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
}
