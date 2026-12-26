package repository_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"os"
	"strings"
	"testing"

	"github.com/daoquocdai/chat-api/internal/module/user/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

func TestSharedEmailAdvisoryIntegration(t *testing.T) {
	url := os.Getenv("SHARED_EMAIL_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires an isolated PostgreSQL database")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	schema := "shared_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = admin.Exec(ctx, `CREATE SCHEMA `+schema); err != nil {
		t.Fatal(err)
	}
	defer admin.Exec(ctx, `DROP SCHEMA `+schema+` CASCADE`)
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	_, err = pool.Exec(ctx, `CREATE TABLE users(username text UNIQUE NOT NULL,email text,email_verified_at timestamptz,kdf jsonb NOT NULL,auth_credential_hash text NOT NULL,erased boolean NOT NULL DEFAULT false,delete_after timestamptz); CREATE UNIQUE INDEX users_email_unique ON users(lower(email)) WHERE email IS NOT NULL`)
	if err != nil {
		t.Fatal(err)
	}
	migration, err := os.ReadFile("../../../../db/migrations/20261227110000_allow_shared_email.sql")
	if err != nil {
		t.Fatal(err)
	}
	up := strings.SplitN(string(migration), "-- +goose Down", 2)[0]
	if _, err = pool.Exec(ctx, up); err != nil {
		t.Fatal(err)
	}
	one := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32))
	two := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{2}, 32))
	hash1, _ := bcrypt.GenerateFromPassword([]byte(one), bcrypt.MinCost)
	hash2, _ := bcrypt.GenerateFromPassword([]byte(two), bcrypt.MinCost)
	_, err = pool.Exec(ctx, `INSERT INTO users(username,email,email_verified_at,kdf,auth_credential_hash) VALUES ('alice','shared@gmail.com',now(),'{}',$1),('bob','shared@gmail.com',now(),'{}',$2)`, string(hash1), string(hash2))
	if err != nil {
		t.Fatal(err)
	}
	repo := repository.New(pool)
	if available, err := repo.RegistrationAvailable(ctx, "charlie", "shared@gmail.com"); err != nil || !available {
		t.Fatal("shared email rejected")
	}
	if available, err := repo.RegistrationAvailable(ctx, "alice", "other@gmail.com"); err != nil || available {
		t.Fatal("duplicate username accepted")
	}
	profiles, err := repo.RegistrationProfiles(ctx, "SHARED@gmail.com")
	if err != nil || len(profiles) != 2 {
		t.Fatalf("profiles=%d error=%v", len(profiles), err)
	}
	if match, err := repo.RegistrationPasswordMatches(ctx, "shared@gmail.com", map[string]string{"alice": one, "bob": one}); err != nil || !match {
		t.Fatal("reused password not detected")
	}
	if match, err := repo.RegistrationPasswordMatches(ctx, "shared@gmail.com", map[string]string{"alice": two, "bob": one}); err != nil || match {
		t.Fatal("different password was incorrectly flagged")
	}
	if _, err = pool.Exec(ctx, `INSERT INTO users(username,email,kdf,auth_credential_hash) VALUES('alice','different@gmail.com','{}','hash')`); err == nil {
		t.Fatal("username uniqueness missing")
	}
	down := strings.SplitN(string(migration), "-- +goose Down", 2)[1]
	if _, err = pool.Exec(ctx, down); err == nil {
		t.Fatal("rollback accepted while shared emails exist")
	}
}
