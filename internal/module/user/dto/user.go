package dto

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"time"

	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
)

// RegisterRequest carries the account registration payload including E2EE KDF, bundle, and vault.
type RegisterRequest struct {
	Username       string               `json:"username"`
	AuthCredential string               `json:"auth_credential"`
	KDF            e2ee.KDFProfile      `json:"kdf"`
	PublicBundle   e2ee.UploadRequest   `json:"public_bundle"`
	AccountVault   e2ee.EncryptedRecord `json:"account_vault"`
}

// LoginRequest carries the username and derived authentication credential for login.
type LoginRequest struct {
	Username       string `json:"username"`
	AuthCredential string `json:"auth_credential"`
}

// UnmarshalJSON strictly decodes RegisterRequest, rejecting missing, duplicate, or unknown keys.
func (r *RegisterRequest) UnmarshalJSON(body []byte) error {
	type wire RegisterRequest
	var value wire
	if err := decodeRequest(body, &value, "username", "auth_credential", "kdf", "public_bundle", "account_vault"); err != nil {
		return err
	}
	*r = RegisterRequest(value)
	return nil
}

// UnmarshalJSON strictly decodes LoginRequest, rejecting missing, duplicate, or unknown keys.
func (r *LoginRequest) UnmarshalJSON(body []byte) error {
	type wire LoginRequest
	var value wire
	if err := decodeRequest(body, &value, "username", "auth_credential"); err != nil {
		return err
	}
	*r = LoginRequest(value)
	return nil
}

// decodeRequest enforces an exact set of required JSON object keys without duplicates
// or trailing tokens, rejecting ambiguous fields and the legacy raw-password contract.
func decodeRequest(body []byte, destination any, names ...string) error {
	allowed := make(map[string]bool, len(names))
	for _, name := range names {
		allowed[name] = false
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	if token, err := decoder.Token(); err != nil || token != json.Delim('{') {
		return errors.New("invalid JSON request")
	}
	for decoder.More() {
		token, err := decoder.Token()
		name, ok := token.(string)
		seen, allowedName := allowed[name]
		if err != nil || !ok || !allowedName || seen {
			return errors.New("invalid JSON request field")
		}
		allowed[name] = true
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return err
		}
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim('}') {
		return errors.New("invalid JSON request")
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("invalid trailing JSON")
	}
	for _, present := range allowed {
		if !present {
			return errors.New("missing JSON request field")
		}
	}
	return json.Unmarshal(body, destination)
}

// UserResponse is the JSON representation returned after account creation.
type UserResponse struct {
	ID        string    `json:"id"`
	Username  string    `json:"username"`
	CreatedAt time.Time `json:"created_at"`
}

// UserSummaryResponse exposes the minimal public identity fields for user directory listings.
type UserSummaryResponse struct {
	ID       string `json:"id"`
	Username string `json:"username"`
}

// TokenResponse is returned by the login endpoint with a Bearer JWT and public user ID.
type TokenResponse struct {
	AccessToken     string                 `json:"access_token"`
	TokenType       string                 `json:"token_type"`
	UserID          string                 `json:"user_id"`
	WrappedVaultKey *model.WrappedVaultKey `json:"wrapped_vault_key,omitempty"`
}

// ToUserResponse maps a domain User to a UserResponse payload.
func ToUserResponse(user model.User) UserResponse {
	return UserResponse{
		ID:        user.ExternalID,
		Username:  user.Username,
		CreatedAt: user.CreatedAt,
	}
}

// ToUserSummaryResponses maps a slice of domain Users to directory summary payloads.
func ToUserSummaryResponses(users []model.User) []UserSummaryResponse {
	responses := make([]UserSummaryResponse, len(users))
	for i, user := range users {
		responses[i] = UserSummaryResponse{
			ID:       user.ExternalID,
			Username: user.Username,
		}
	}

	return responses
}
