package token

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// Sentinel errors returned when constructing, creating, or verifying JWT session tokens.
var (
	ErrSecretRequired  = errors.New("JWT secret is required")
	ErrInvalidLifetime = errors.New("JWT lifetime must be at least one second")
	ErrUserIDRequired  = errors.New("user ID is required")
	ErrInvalidToken    = errors.New("invalid token")
	ErrExpiredToken    = errors.New("token has expired")
)

// header represents the JOSE header of an HS256-signed JWT.
type header struct {
	Algorithm string `json:"alg"`
	Type      string `json:"typ"`
}

// claims holds the registered subject and lifetime timestamps embedded in a token.
type claims struct {
	Subject   string `json:"sub"`
	IssuedAt  int64  `json:"iat"`
	ExpiresAt int64  `json:"exp"`
	Version   int64  `json:"ver"`
}

// JWT creates and verifies HMAC-SHA256 access tokens with a fixed lifetime.
type JWT struct {
	secret   []byte
	lifetime time.Duration
}

// NewJWT validates the signing secret and token lifetime before constructing a JWT helper.
func NewJWT(secret string, lifetime time.Duration) (*JWT, error) {
	if secret == "" {
		return nil, ErrSecretRequired
	}
	if lifetime < time.Second {
		return nil, ErrInvalidLifetime
	}

	return &JWT{
		secret:   []byte(secret),
		lifetime: lifetime,
	}, nil
}

// Create issues a signed HS256 JWT whose subject claim is the authenticated user's public ID.
func (j *JWT) Create(userID string) (string, error) {
	return j.CreateWithVersion(userID, 0)
}

func (j *JWT) CreateWithVersion(userID string, version int64) (string, error) {
	if userID == "" {
		return "", ErrUserIDRequired
	}
	if version < 0 {
		return "", ErrInvalidToken
	}

	now := time.Now().UTC()
	headerJSON, err := json.Marshal(header{Algorithm: "HS256", Type: "JWT"})
	if err != nil {
		return "", err
	}
	claimsJSON, err := json.Marshal(claims{
		Subject:   userID,
		IssuedAt:  now.Unix(),
		ExpiresAt: now.Add(j.lifetime).Unix(),
		Version:   version,
	})
	if err != nil {
		return "", err
	}

	encodedHeader := base64.RawURLEncoding.EncodeToString(headerJSON)
	encodedClaims := base64.RawURLEncoding.EncodeToString(claimsJSON)
	unsignedToken := encodedHeader + "." + encodedClaims

	encodedSignature := base64.RawURLEncoding.EncodeToString(j.sign(unsignedToken))
	return unsignedToken + "." + encodedSignature, nil
}

// VerifyWithVersion returns the signed session version; tokens issued before
// session versioning have version zero.
func (j *JWT) VerifyWithVersion(value string) (string, int64, error) {
	userID, err := j.Verify(value)
	if err != nil {
		return "", 0, err
	}
	parts := strings.Split(value, ".")
	data, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", 0, ErrInvalidToken
	}
	var c claims
	if json.Unmarshal(data, &c) != nil || c.Version < 0 {
		return "", 0, ErrInvalidToken
	}
	return userID, c.Version, nil
}

// Verify checks the JWT structure, HS256 header, HMAC signature, and expiration,
// returning the authenticated user's subject ID on success.
func (j *JWT) Verify(value string) (string, error) {
	parts := strings.Split(value, ".")
	if len(parts) != 3 {
		return "", ErrInvalidToken
	}

	headerJSON, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return "", ErrInvalidToken
	}
	var tokenHeader header
	if err := json.Unmarshal(headerJSON, &tokenHeader); err != nil ||
		tokenHeader.Algorithm != "HS256" || tokenHeader.Type != "JWT" {
		return "", ErrInvalidToken
	}

	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return "", ErrInvalidToken
	}
	unsignedToken := parts[0] + "." + parts[1]
	if !hmac.Equal(signature, j.sign(unsignedToken)) {
		return "", ErrInvalidToken
	}

	claimsJSON, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", ErrInvalidToken
	}
	var tokenClaims claims
	if err := json.Unmarshal(claimsJSON, &tokenClaims); err != nil ||
		tokenClaims.Subject == "" || tokenClaims.IssuedAt <= 0 ||
		tokenClaims.ExpiresAt <= tokenClaims.IssuedAt {
		return "", ErrInvalidToken
	}
	if tokenClaims.ExpiresAt <= time.Now().UTC().Unix() {
		return "", ErrExpiredToken
	}

	return tokenClaims.Subject, nil
}

// sign computes the raw HMAC-SHA256 digest over the base64url-encoded header and claims.
func (j *JWT) sign(value string) []byte {
	mac := hmac.New(sha256.New, j.secret)
	_, _ = mac.Write([]byte(value))
	return mac.Sum(nil)
}
