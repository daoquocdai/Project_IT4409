package service

import (
	"context"
	"encoding/base64"
	"errors"

	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"golang.org/x/crypto/bcrypt"
)

// Repository defines persistence operations required by the user service.
type Repository interface {
	CompleteLogin(ctx context.Context, id string) error
	CreateAccount(ctx context.Context, registration model.AccountRegistration) (model.User, error)
	GetAuthParamsByUsername(ctx context.Context, username string) (model.AuthParams, error)
	GetCredentialsByUsername(ctx context.Context, username string) (model.Credentials, error)
	GetByExternalID(ctx context.Context, externalID string) (model.User, error)
	List(ctx context.Context) ([]model.User, error)
}

// TokenCreator signs session access tokens for authenticated users.
type TokenCreator interface {
	Create(userID string) (string, error)
}

// Service coordinates account registration, credential verification, and user lookups.
type Service struct {
	repository Repository
	tokens     TokenCreator
}

// New constructs a user Service with the given repository and token creator.
func New(repository Repository, tokens TokenCreator) *Service {
	return &Service{
		repository: repository,
		tokens:     tokens,
	}
}

// GetByExternalID looks up a user by public UUID after rejecting empty identifiers.
func (s *Service) GetByExternalID(ctx context.Context, externalID string) (model.User, error) {
	if externalID == "" {
		return model.User{}, model.ErrInvalidUserID
	}

	return s.repository.GetByExternalID(ctx, externalID)
}

// List returns all registered users from the repository.
func (s *Service) List(ctx context.Context) ([]model.User, error) {
	return s.repository.List(ctx)
}

// Register normalizes the username, validates the derived auth credential and E2EE
// recovery bundle before hashing with bcrypt and persisting the new account.
func (s *Service) Register(ctx context.Context, username, authCredential string, kdf e2ee.KDFProfile, publicBundle e2ee.UploadRequest, accountVault e2ee.EncryptedRecord) (model.User, error) {
	registration, err := PrepareRegistration(username, authCredential, kdf, publicBundle, accountVault)
	if err != nil {
		return model.User{}, err
	}
	return s.repository.CreateAccount(ctx, registration)
}

// PrepareRegistration validates key material and hashes the derived credential before temporary storage.
func PrepareRegistration(username, authCredential string, kdf e2ee.KDFProfile, publicBundle e2ee.UploadRequest, accountVault e2ee.EncryptedRecord) (model.AccountRegistration, error) {
	username, err := model.NormalizeUsername(username)
	if err != nil {
		return model.AccountRegistration{}, err
	}
	if !validAuthCredential(authCredential) {
		return model.AccountRegistration{}, model.ErrInvalidAuthCredential
	}
	if e2ee.ValidateKDFProfile(kdf) != nil || e2ee.ValidatePublicBundle(publicBundle) != nil ||
		e2ee.ValidateEncryptedRecord(accountVault, e2ee.MaxVaultCiphertextBytes) != nil {
		return model.AccountRegistration{}, model.ErrInvalidAccountData
	}

	credentialHash, err := bcrypt.GenerateFromPassword([]byte(authCredential), bcrypt.DefaultCost)
	if err != nil {
		return model.AccountRegistration{}, err
	}

	return model.AccountRegistration{
		Username: username, AuthCredentialHash: string(credentialHash),
		KDF: kdf, PublicBundle: publicBundle, AccountVault: accountVault,
	}, nil
}

// AuthParams normalizes the username and returns the stored KDF parameters for login.
func (s *Service) AuthParams(ctx context.Context, username string) (model.AuthParams, error) {
	username, err := model.NormalizeUsername(username)
	if err != nil {
		return model.AuthParams{}, err
	}
	return s.repository.GetAuthParamsByUsername(ctx, username)
}

// Login validates the derived auth credential against the stored bcrypt hash and
// returns a signed JWT access token on success.
func (s *Service) Login(ctx context.Context, username, authCredential string) (model.LoginResult, error) {
	username, err := model.NormalizeUsername(username)
	if err != nil || !validAuthCredential(authCredential) {
		return model.LoginResult{}, model.ErrInvalidCredentials
	}

	credentials, err := s.repository.GetCredentialsByUsername(ctx, username)
	if err != nil {
		if errors.Is(err, model.ErrUserNotFound) {
			return model.LoginResult{}, model.ErrInvalidCredentials
		}

		return model.LoginResult{}, err
	}

	if err := bcrypt.CompareHashAndPassword([]byte(credentials.AuthCredentialHash), []byte(authCredential)); err != nil {
		if errors.Is(err, bcrypt.ErrMismatchedHashAndPassword) {
			return model.LoginResult{}, model.ErrInvalidCredentials
		}

		return model.LoginResult{}, err
	}

	if err := s.repository.CompleteLogin(ctx, credentials.User.ExternalID); err != nil {
		return model.LoginResult{}, err
	}
	var accessToken string
	if versioned, ok := s.tokens.(interface {
		CreateWithVersion(string, int64) (string, error)
	}); ok {
		accessToken, err = versioned.CreateWithVersion(credentials.User.ExternalID, credentials.AuthVersion)
	} else {
		accessToken, err = s.tokens.Create(credentials.User.ExternalID)
	}
	if err != nil {
		return model.LoginResult{}, err
	}
	return model.LoginResult{AccessToken: accessToken, UserID: credentials.User.ExternalID, WrappedVaultKey: credentials.WrappedVaultKey}, nil
}

// validAuthCredential verifies that value is a canonical standard Base64 encoding of 32 bytes.
func validAuthCredential(value string) bool {
	if len(value) != base64.StdEncoding.EncodedLen(32) {
		return false
	}
	decoded, err := base64.StdEncoding.Strict().DecodeString(value)
	return err == nil && len(decoded) == 32 && base64.StdEncoding.EncodeToString(decoded) == value
}
