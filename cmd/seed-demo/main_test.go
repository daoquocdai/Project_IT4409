package main

import (
	"context"
	"testing"

	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/module/user/model"
)

type testAccounts struct {
	users   map[string]e2ee.KDFProfile
	created int
}

func (a *testAccounts) AuthParams(_ context.Context, name string) (model.AuthParams, error) {
	profile, ok := a.users[name]
	if !ok {
		return model.AuthParams{}, model.ErrUserNotFound
	}
	return model.AuthParams{Username: name, KDF: profile}, nil
}

func (a *testAccounts) Register(_ context.Context, name, credential string, kdf e2ee.KDFProfile, public e2ee.UploadRequest, vault e2ee.EncryptedRecord) (model.User, error) {
	keys, err := e2ee.DeriveCredentials(name, "12345678", kdf)
	if err != nil || keys.AuthCredential != credential {
		panic("invalid demo credentials")
	}
	if _, err := e2ee.OpenAccountVault(keys.VaultKey, name, kdf, public, vault); err != nil {
		panic(err)
	}
	a.users[name] = kdf
	a.created++
	return model.User{Username: name}, nil
}

func TestSeedCreatesValidVaultsAndDoesNotReplaceAccounts(t *testing.T) {
	a := &testAccounts{users: make(map[string]e2ee.KDFProfile)}
	if err := seed(context.Background(), a, demoUsers); err != nil {
		t.Fatal(err)
	}
	if a.created != len(demoUsers) {
		t.Fatalf("created %d accounts, want %d", a.created, len(demoUsers))
	}
	if err := seed(context.Background(), a, demoUsers); err != nil {
		t.Fatal(err)
	}
	if a.created != len(demoUsers) {
		t.Fatalf("second run recreated accounts: %d", a.created)
	}
}
