package repository

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"

	"github.com/daoquocdai/chat-api/internal/database/sqlc"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

// PostgresRepository persists and queries user accounts in PostgreSQL using sqlc-generated queries.
type PostgresRepository struct {
	pool    *pgxpool.Pool
	queries *sqlc.Queries
}

// New constructs a PostgresRepository backed by the given connection pool.
func New(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool, queries: sqlc.New(pool)}
}

// PasswordChangeHash retrieves only active account credentials for a password change.
func (r *PostgresRepository) PasswordChangeHash(ctx context.Context, userID string) (string, error) {
	var hash string
	err := r.pool.QueryRow(ctx, `SELECT auth_credential_hash FROM users WHERE external_id=$1 AND NOT erased AND delete_after IS NULL`, userID).Scan(&hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", model.ErrUserNotFound
	}
	return hash, err
}

func (r *PostgresRepository) PasswordChangeEmail(ctx context.Context, userID string) (string, error) {
	var email *string
	err := r.pool.QueryRow(ctx, `SELECT email FROM users WHERE external_id=$1 AND NOT erased AND delete_after IS NULL`, userID).Scan(&email)
	if err != nil {
		return "", err
	}
	if email == nil {
		return "", nil
	}
	return *email, nil
}

// RegistrationAvailable checks the unique username; verified emails may be shared.
func (r *PostgresRepository) RegistrationAvailable(ctx context.Context, username, email string) (bool, error) {
	var taken bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE username=$1)`, username).Scan(&taken)
	return !taken, err
}

// RegistrationProfiles is called only after the caller proves control of the email.
func (r *PostgresRepository) RegistrationProfiles(ctx context.Context, email string) ([]model.AuthParams, error) {
	rows, err := r.pool.Query(ctx, `SELECT username,kdf FROM users WHERE lower(email)=lower($1) AND email_verified_at IS NOT NULL AND NOT erased AND delete_after IS NULL ORDER BY username LIMIT 51`, email)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	profiles := make([]model.AuthParams, 0)
	for rows.Next() {
		var p model.AuthParams
		var kdf []byte
		if err = rows.Scan(&p.Username, &kdf); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(kdf, &p.KDF); err != nil {
			return nil, err
		}
		profiles = append(profiles, p)
		if len(profiles) > 50 {
			return nil, errors.New("too many accounts for advisory check")
		}
	}
	return profiles, rows.Err()
}

// RegistrationPasswordMatches compares derived credentials without receiving
// raw passwords or returning password hashes. It is an advisory UI check.
func (r *PostgresRepository) RegistrationPasswordMatches(ctx context.Context, email string, candidates map[string]string) (bool, error) {
	rows, err := r.pool.Query(ctx, `SELECT username,auth_credential_hash FROM users WHERE lower(email)=lower($1) AND email_verified_at IS NOT NULL AND NOT erased AND delete_after IS NULL ORDER BY username LIMIT 51`, email)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	count := 0
	matched := false
	for rows.Next() {
		var username, hash string
		if err = rows.Scan(&username, &hash); err != nil {
			return false, err
		}
		count++
		if count > 50 {
			return false, errors.New("too many accounts for advisory check")
		}
		if candidate, ok := candidates[username]; ok && bcrypt.CompareHashAndPassword([]byte(hash), []byte(candidate)) == nil {
			matched = true
		}
	}
	return matched, rows.Err()
}

// CommitPasswordChange atomically stores the bcrypt hash and encrypted stable vault key.
// The version increment only becomes session revocation once all authentication paths check it.
func (r *PostgresRepository) CommitPasswordChange(ctx context.Context, userID, expectedHash, newHash string, wrapper model.WrappedVaultKey) (bool, error) {
	encoded, err := json.Marshal(wrapper)
	if err != nil {
		return false, err
	}
	result, err := r.pool.Exec(ctx, `UPDATE users SET auth_credential_hash=$1, wrapped_vault_key=$2, auth_version=auth_version+1 WHERE external_id=$3 AND auth_credential_hash=$4 AND NOT erased AND delete_after IS NULL`, newHash, encoded, userID, expectedHash)
	if err != nil {
		return false, err
	}
	return result.RowsAffected() == 1, nil
}

// CreateAccount inserts a new user record together with its initial E2EE one-time prekeys
// in a single database transaction, mapping unique username conflicts to model.ErrUsernameTaken.
func (r *PostgresRepository) CreateAccount(ctx context.Context, registration model.AccountRegistration) (model.User, error) {
	kdf, err := json.Marshal(registration.KDF)
	if err != nil {
		return model.User{}, err
	}
	publicBundle, err := json.Marshal(registration.PublicBundle)
	if err != nil {
		return model.User{}, err
	}
	accountVault, err := json.Marshal(registration.AccountVault)
	if err != nil {
		return model.User{}, err
	}

	var saved model.User
	err = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		queries := sqlc.New(tx)
		user, err := queries.CreateUserAccount(ctx, sqlc.CreateUserAccountParams{
			Username: registration.Username, AuthCredentialHash: registration.AuthCredentialHash,
			Kdf: kdf, PublicBundle: publicBundle, AccountVault: accountVault,
		})
		if err != nil {
			return err
		}
		if registration.Email != "" {
			if _, err := tx.Exec(ctx, `UPDATE users SET email=$1, email_verified_at=now() WHERE id=$2`, registration.Email, user.ID); err != nil {
				return err
			}
		}
		for _, prekey := range registration.PublicBundle.OneTimePrekeys {
			publicKey, err := base64.StdEncoding.Strict().DecodeString(prekey.PublicKey)
			if err != nil {
				return err
			}
			if err := queries.InsertE2EEOneTimePrekey(ctx, sqlc.InsertE2EEOneTimePrekeyParams{
				UserID: user.ID, KeyID: prekey.KeyID, PublicKey: publicKey,
			}); err != nil {
				return err
			}
		}
		saved = toModel(user.ID, user.ExternalID, user.Username, user.CreatedAt)
		return nil
	})
	if err != nil {
		var pgErr *pgconn.PgError

		if errors.As(err, &pgErr) &&
			pgErr.Code == "23505" &&
			pgErr.ConstraintName == "users_username_key" {
			return model.User{}, model.ErrUsernameTaken
		}

		return model.User{}, err
	}

	return saved, nil
}

// GetAuthParamsByUsername loads the stored KDF profile needed to derive login credentials.
func (r *PostgresRepository) GetAuthParamsByUsername(ctx context.Context, username string) (model.AuthParams, error) {
	stored, err := r.queries.GetAuthParamsByUsername(ctx, username)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.AuthParams{}, model.ErrUserNotFound
	}
	if err != nil {
		return model.AuthParams{}, err
	}
	params := model.AuthParams{Username: stored.Username}
	if err := json.Unmarshal(stored.Kdf, &params.KDF); err != nil {
		return model.AuthParams{}, err
	}
	return params, nil
}

// GetCredentialsByUsername fetches the user profile and stored auth credential hash for login verification.
func (r *PostgresRepository) GetCredentialsByUsername(
	ctx context.Context,
	username string,
) (model.Credentials, error) {
	user, err := r.queries.GetUserCredentialsByUsername(ctx, username)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return model.Credentials{}, model.ErrUserNotFound
		}

		return model.Credentials{}, err
	}

	var wrapper *model.WrappedVaultKey
	if len(user.WrappedVaultKey) > 0 {
		wrapper = new(model.WrappedVaultKey)
		if err := json.Unmarshal(user.WrappedVaultKey, wrapper); err != nil {
			return model.Credentials{}, err
		}
	}
	return model.Credentials{
		User:               toModel(user.ID, user.ExternalID, user.Username, user.CreatedAt),
		AuthCredentialHash: user.AuthCredentialHash,
		AuthVersion:        user.AuthVersion,
		WrappedVaultKey:    wrapper,
	}, nil
}

// GetByExternalID validates a public UUID string and loads the matching user record.
func (r *PostgresRepository) GetByExternalID(ctx context.Context, externalID string) (model.User, error) {
	var id pgtype.UUID

	if err := id.Scan(externalID); err != nil {
		return model.User{}, model.ErrInvalidUserID
	}

	user, err := r.queries.GetUserByExternalID(ctx, id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return model.User{}, model.ErrUserNotFound
		}

		return model.User{}, err
	}

	return toModel(user.ID, user.ExternalID, user.Username, user.CreatedAt), nil
}

// List returns all registered users ordered deterministically by username and internal ID.
func (r *PostgresRepository) List(ctx context.Context) ([]model.User, error) {
	users, err := r.queries.ListUsers(ctx)
	if err != nil {
		return nil, err
	}

	result := make([]model.User, len(users))
	for i, user := range users {
		result[i] = toModel(user.ID, user.ExternalID, user.Username, user.CreatedAt)
	}

	return result, nil
}

func (r *PostgresRepository) CompleteLogin(ctx context.Context, id string) error {
	tag, err := r.pool.Exec(ctx, `UPDATE users SET delete_after=delete_after WHERE external_id=$1 AND NOT erased AND delete_after IS NULL`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return model.ErrInvalidCredentials
	}
	return nil
}

// toModel converts database column values into the domain User representation.
func toModel(
	id int64,
	externalID pgtype.UUID,
	username string,
	createdAt pgtype.Timestamptz,
) model.User {
	return model.User{
		ID:         id,
		ExternalID: externalID.String(),
		Username:   username,
		CreatedAt:  createdAt.Time,
	}
}
