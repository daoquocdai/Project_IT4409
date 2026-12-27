package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRenderOverridesAndLocalDefaults(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yml")
	data, err := os.ReadFile("config.yml.example")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PORT", "10000")
	t.Setenv("MINI_HERMES_WS_PUBLIC_URL", "wss://gateway.example/ws")
	t.Setenv("MINI_HERMES_WS_ALLOWED_ORIGINS", "app.example, preview.example")
	t.Setenv("MINI_HERMES_REDIS_URL", "rediss://example:password@redis.example:6380/1")
	t.Setenv("MINI_HERMES_TURN_URLS", "turn:turn.example:3478,turns:turn.example:5349")
	t.Setenv("MINI_HERMES_TURN_SECRET", "test-only-secret")
	api, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	gw, err := LoadGateway(path)
	if err != nil {
		t.Fatal(err)
	}
	if api.HTTPAddress != ":10000" || gw.WSAddress != ":10000" {
		t.Fatalf("incorrect ports: %q %q", api.HTTPAddress, gw.WSAddress)
	}
	if api.WSPublicURL != "wss://gateway.example/ws" || len(gw.WSOrigins) != 2 || gw.WSOrigins[0] != "app.example" {
		t.Fatal("incorrect websocket settings")
	}
	opts, err := api.Redis.RedisOptions()
	if err != nil {
		t.Fatal(err)
	}
	if opts.TLSConfig == nil || opts.Addr != "redis.example:6380" || opts.DB != 1 {
		t.Fatal("Redis TLS URL not applied")
	}
	if len(api.TURNURLs) != 2 || api.TURNSecret == "" {
		t.Fatal("TURN not configured")
	}
}

// The example secrets are public, so a deployment still using one must be noticed.
func TestPublishedJWTSecretsAreRecognised(t *testing.T) {
	t.Setenv("MINI_HERMES_JWT_SECRET", "")
	cfg, err := Load("config.yml.example")
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Auth.PublicSecret() {
		t.Fatal("example JWT secret not recognised")
	}
	if compose, err := os.ReadFile("../docker-compose.yml"); err == nil {
		found := false
		for _, secret := range publicJWTSecrets {
			found = found || strings.Contains(string(compose), "MINI_HERMES_JWT_SECRET:-"+secret+"}")
		}
		if !found {
			t.Fatal("default Compose JWT secret not recognised")
		}
	}
	t.Setenv("MINI_HERMES_JWT_SECRET", "a-private-value-that-is-not-in-the-repository")
	if cfg, err = Load("config.yml.example"); err != nil || cfg.Auth.PublicSecret() {
		t.Fatal("private JWT secret reported as public")
	}
}

func TestIncompleteTURNConfigurationFails(t *testing.T) {
	path := "config.yml.example"
	t.Setenv("MINI_HERMES_TURN_URLS", "turn:example.org:3478")
	t.Setenv("MINI_HERMES_TURN_SECRET", "")
	if _, err := Load(path); err == nil {
		t.Fatal("incomplete TURN configuration accepted")
	}
}

func TestEmailConfigEnvironmentAndLegacySender(t *testing.T) {
	t.Setenv("MINI_HERMES_EMAIL_FROM", "  sender@example.com  ")
	t.Setenv("MINI_HERMES_GMAIL_SENDER", "legacy@example.com")
	t.Setenv("MINI_HERMES_GMAIL_CLIENT_ID", " id ")
	t.Setenv("MINI_HERMES_GMAIL_CLIENT_SECRET", " secret ")
	t.Setenv("MINI_HERMES_GMAIL_REFRESH_TOKEN", " token ")
	t.Setenv("MINI_HERMES_OTP_SECRET", " 01234567890123456789012345678901 ")
	cfg, err := Load("config.yml.example")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Email.From != "sender@example.com" || cfg.Email.ClientID != "id" || cfg.Email.ClientSecret != "secret" || cfg.Email.RefreshToken != "token" || cfg.Email.OTPSecret != "01234567890123456789012345678901" {
		t.Fatal("email environment configuration not applied")
	}
	if cfg.Email.TestURL != "" {
		t.Fatal("mail must go to Google unless a test service is configured")
	}
	t.Setenv("MINI_HERMES_EMAIL_FROM", "")
	cfg, err = Load("config.yml.example")
	if err != nil || cfg.Email.From != "legacy@example.com" {
		t.Fatal("legacy sender configuration not applied")
	}
}

func TestEmailConfigYAMLIsPreservedWithoutOverrides(t *testing.T) {
	for _, name := range []string{"MINI_HERMES_EMAIL_FROM", "MINI_HERMES_GMAIL_SENDER", "MINI_HERMES_GMAIL_CLIENT_ID", "MINI_HERMES_GMAIL_CLIENT_SECRET", "MINI_HERMES_GMAIL_REFRESH_TOKEN", "MINI_HERMES_OTP_SECRET"} {
		t.Setenv(name, "")
	}
	data, err := os.ReadFile("config.yml.example")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "config.yml")
	data = append(data, []byte("\nemail:\n  from: yaml@example.com\n  client_id: yaml-id\n")...)
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	cfg, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Email.From != "yaml@example.com" || cfg.Email.ClientID != "yaml-id" {
		t.Fatal("email YAML configuration not preserved")
	}
}
