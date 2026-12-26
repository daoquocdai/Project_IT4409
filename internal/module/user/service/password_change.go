package service

import (
	"context"
	"encoding/base64"
	"errors"

	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"golang.org/x/crypto/bcrypt"
)

var (
	ErrCurrentCredential      = errors.New("invalid current credential")
	ErrSameCredential         = errors.New("new credential must differ")
	ErrPasswordChangeConflict = errors.New("password change conflict")
	ErrInvalidWrappedVaultKey = errors.New("invalid wrapped vault key")
)

// WrappedVaultKey contains only encrypted key material, never a plaintext vault key.
type WrappedVaultKey = model.WrappedVaultKey

// PasswordChangeRepository must compare expectedHash atomically when committing.
// A production implementation must also persist the wrapper and revoke sessions
// in the same transaction before this service is exposed through an HTTP route.
type PasswordChangeRepository interface {
	PasswordChangeHash(context.Context, string) (string, error)
	CommitPasswordChange(context.Context, string, string, string, WrappedVaultKey) (bool, error)
}

// PasswordChanger validates password-derived credentials without receiving passwords.
type PasswordChanger struct{ Repository PasswordChangeRepository }

func validWrappedVaultKey(record WrappedVaultKey) bool {
	decode := func(value string, size int) bool {
		data, err := base64.StdEncoding.Strict().DecodeString(value)
		return err == nil && len(data) == size && base64.StdEncoding.EncodeToString(data) == value
	}
	return record.Version == 1 && decode(record.Nonce, 12) && decode(record.Ciphertext, 48)
}

// Change is not wired to the API: repository atomicity and session revocation
// must be implemented and tested before exposing it to users.
func (s PasswordChanger) Change(ctx context.Context, userID, currentCredential, newCredential string, wrapper WrappedVaultKey) error {
	if userID == "" || !validAuthCredential(currentCredential) || !validAuthCredential(newCredential) {
		return ErrCurrentCredential
	}
	if !validWrappedVaultKey(wrapper) {
		return ErrInvalidWrappedVaultKey
	}
	oldHash, err := s.Repository.PasswordChangeHash(ctx, userID)
	if err != nil {
		return err
	}
	if bcrypt.CompareHashAndPassword([]byte(oldHash), []byte(currentCredential)) != nil {
		return ErrCurrentCredential
	}
	if bcrypt.CompareHashAndPassword([]byte(oldHash), []byte(newCredential)) == nil {
		return ErrSameCredential
	}
	newHash, err := bcrypt.GenerateFromPassword([]byte(newCredential), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	updated, err := s.Repository.CommitPasswordChange(ctx, userID, oldHash, string(newHash), wrapper)
	if err != nil {
		return err
	}
	if !updated {
		return ErrPasswordChangeConflict
	}
	return nil
}
