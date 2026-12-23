// seed-demo initializes local demonstration accounts using the same account
// creation service and E2EE vault format as registration. Never use in production.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
	"github.com/daoquocdai/chat-api/internal/module/user/repository"
	"github.com/daoquocdai/chat-api/internal/module/user/service"
	"github.com/jackc/pgx/v5/pgxpool"
)

var demoUsers = []string{"lê công dũng", "trần viết linh", "đào quốc đại", "trịnh hải bình", "phi hoàng"}

type accountService interface {
	AuthParams(context.Context, string) (model.AuthParams, error)
	Register(context.Context, string, string, e2ee.KDFProfile, e2ee.UploadRequest, e2ee.EncryptedRecord) (model.User, error)
}

func seed(ctx context.Context, accounts accountService) error {
	for _, username := range demoUsers {
		_, err := accounts.AuthParams(ctx, username)
		if err == nil {
			log.Printf("demo account %q already exists; left unchanged", username)
			continue
		}
		if !errors.Is(err, model.ErrUserNotFound) {
			return fmt.Errorf("check %q: %w", username, err)
		}
		if err := createAccount(ctx, accounts, username); err != nil {
			if errors.Is(err, model.ErrUsernameTaken) {
				log.Printf("demo account %q already exists; left unchanged", username)
				continue
			}
			return fmt.Errorf("create %q: %w", username, err)
		}
		log.Printf("demo account %q created", username)
	}
	return nil
}

func createAccount(ctx context.Context, accounts accountService, username string) error {
	profile, err := e2ee.NewKDFProfile()
	if err != nil {
		return err
	}
	keys, err := e2ee.DeriveCredentials(username, "12345678", profile)
	if err != nil {
		return err
	}
	defer clear(keys.VaultKey[:])
	vault, public, err := e2ee.GenerateAccountVault()
	if err != nil {
		return err
	}
	encrypted, err := e2ee.EncryptAccountVault(keys.VaultKey, username, profile, public, vault)
	if err != nil {
		return err
	}
	_, err = accounts.Register(ctx, username, keys.AuthCredential, profile, public, encrypted)
	return err
}

func main() {
	if !strings.EqualFold(os.Getenv("MINI_HERMES_SEED_DEMO"), "true") {
		log.Print("demo accounts disabled")
		return
	}
	databaseURL := os.Getenv("MINI_HERMES_DATABASE_URL")
	if databaseURL == "" {
		log.Fatal("MINI_HERMES_DATABASE_URL is required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()
	if err := seed(ctx, service.New(repository.New(pool), nil)); err != nil {
		log.Fatal(err)
	}
}
