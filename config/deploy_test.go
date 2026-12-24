package config

import (
	"os"
	"path/filepath"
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

func TestIncompleteTURNConfigurationFails(t *testing.T) {
	path := "config.yml.example"
	t.Setenv("MINI_HERMES_TURN_URLS", "turn:example.org:3478")
	t.Setenv("MINI_HERMES_TURN_SECRET", "")
	if _, err := Load(path); err == nil {
		t.Fatal("incomplete TURN configuration accepted")
	}
}
