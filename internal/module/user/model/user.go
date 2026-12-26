package model

import (
	"time"

	"github.com/daoquocdai/chat-api/internal/e2ee"
)

// User represents a persisted account with both internal numeric ID and public UUID.
type User struct {
	ID         int64
	ExternalID string
	Username   string
	CreatedAt  time.Time
}

// Credentials pairs a User record with the stored password-derived auth credential hash.
type Credentials struct {
	User               User
	AuthCredentialHash string
	AuthVersion        int64
	WrappedVaultKey    *WrappedVaultKey
}

// WrappedVaultKey holds an encrypted copy of the stable E2EE vault key.
type WrappedVaultKey struct {
	Version    int    `json:"version"`
	Nonce      string `json:"nonce"`
	Ciphertext string `json:"ciphertext"`
}

// AccountRegistration contains the normalized username, derived auth hash, and
// E2EE key material required to create a new account atomically.
type AccountRegistration struct {
	Username           string
	Email              string
	AuthCredentialHash string
	KDF                e2ee.KDFProfile
	PublicBundle       e2ee.UploadRequest
	AccountVault       e2ee.EncryptedRecord
}

// AuthParams exposes the KDF parameters needed by a client to derive login credentials.
type AuthParams struct {
	Username string          `json:"username"`
	KDF      e2ee.KDFProfile `json:"kdf"`
}

// LoginResult is returned after successful authentication with a signed JWT and public user ID.
type LoginResult struct {
	AccessToken     string
	UserID          string
	WrappedVaultKey *WrappedVaultKey
}
