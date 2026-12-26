package middleware

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// AuthenticatedUserIDKey is the Gin context key storing the verified caller's public user ID.
const AuthenticatedUserIDKey = "authenticated_user_id"
const AuthenticatedVersionKey = "authenticated_version"

// TokenVerifier validates a Bearer access token and returns the subject user ID.
type TokenVerifier interface {
	Verify(token string) (string, error)
}

// RequireAuthentication enforces a valid Bearer token on protected routes and stores
// the authenticated user's public ID in the Gin context.
func RequireAuthentication(verifier TokenVerifier, guards ...gin.HandlerFunc) gin.HandlerFunc {
	return func(c *gin.Context) {
		value := strings.Fields(c.GetHeader("Authorization"))
		if len(value) != 2 || !strings.EqualFold(value[0], "Bearer") {
			abortUnauthorized(c)
			return
		}

		var userID string
		var version int64
		var err error
		if v, ok := verifier.(interface {
			VerifyWithVersion(string) (string, int64, error)
		}); ok {
			userID, version, err = v.VerifyWithVersion(value[1])
		} else {
			userID, err = verifier.Verify(value[1])
		}
		if err != nil {
			abortUnauthorized(c)
			return
		}

		c.Set(AuthenticatedUserIDKey, userID)
		c.Set(AuthenticatedVersionKey, version)
		for _, guard := range guards {
			guard(c)
			if c.IsAborted() {
				return
			}
		}
		c.Next()
	}
}

func AuthenticatedVersion(c *gin.Context) int64 {
	value, _ := c.Get(AuthenticatedVersionKey)
	version, _ := value.(int64)
	return version
}

// AuthenticatedUserID retrieves the verified user ID populated by RequireAuthentication.
func AuthenticatedUserID(c *gin.Context) (string, bool) {
	userID, ok := c.Get(AuthenticatedUserIDKey)
	if !ok {
		return "", false
	}

	value, ok := userID.(string)
	return value, ok
}

// abortUnauthorized halts request processing with an HTTP 401 JSON error response.
func abortUnauthorized(c *gin.Context) {
	c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
}
