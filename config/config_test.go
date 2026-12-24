package config

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func loadExample(t *testing.T) (Config, error) {
	t.Helper()
	data, err := os.ReadFile("config.yml.example")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "config.yml")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return Load(path)
}

func clearEnvironment(t *testing.T) {
	t.Helper()
	for _, entry := range os.Environ() {
		if name, _, _ := strings.Cut(entry, "="); strings.HasPrefix(name, "MINI_HERMES_") || name == "ATTACHMENT_DIR" {
			t.Setenv(name, "")
		}
	}
	t.Setenv("MINI_HERMES_JWT_SECRET", "config-test-secret-that-is-long-enough")
}

func TestExampleDefaults(t *testing.T) {
	clearEnvironment(t)
	cfg, err := loadExample(t)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.SecureCookies() || !strings.HasPrefix(cfg.WSPublicURL, "ws://") {
		t.Fatalf("local setup needs plain HTTP cookies: %q", cfg.WSPublicURL)
	}
	if len(cfg.ICE.STUNURLs) != 1 || len(cfg.ICE.TURNURLs) != 0 || len(cfg.TrustedProxies) != 0 {
		t.Fatalf("defaults = %+v", cfg)
	}
}

func TestDeploymentEnvironment(t *testing.T) {
	clearEnvironment(t)
	t.Setenv("MINI_HERMES_WS_PUBLIC_URL", "wss://chat.example/ws")
	t.Setenv("MINI_HERMES_WS_ALLOWED_ORIGINS", "chat.example, www.chat.example ,")
	t.Setenv("MINI_HERMES_TRUSTED_PROXIES", "10.0.0.2")
	t.Setenv("MINI_HERMES_STUN_URLS", "stun:stun.example:3478")
	t.Setenv("MINI_HERMES_TURN_URLS", "turn:turn.example:3478,turns:turn.example:5349")
	t.Setenv("MINI_HERMES_TURN_SECRET", "secret")
	cfg, err := loadExample(t)
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.SecureCookies() || cfg.WSPublicURL != "wss://chat.example/ws" {
		t.Fatalf("public URL = %q", cfg.WSPublicURL)
	}
	if !reflect.DeepEqual(cfg.WSOrigins, []string{"chat.example", "www.chat.example"}) || !reflect.DeepEqual(cfg.TrustedProxies, []string{"10.0.0.2"}) {
		t.Fatalf("origins = %v, proxies = %v", cfg.WSOrigins, cfg.TrustedProxies)
	}
	want := ICEConfig{STUNURLs: []string{"stun:stun.example:3478"}, TURNURLs: []string{"turn:turn.example:3478", "turns:turn.example:5349"}, TURNSecret: "secret"}
	if !reflect.DeepEqual(cfg.ICE, want) {
		t.Fatalf("ICE = %+v", cfg.ICE)
	}
}

func TestInvalidICEStopsStartup(t *testing.T) {
	for name, environment := range map[string]map[string]string{
		"TURN without credentials": {"MINI_HERMES_TURN_URLS": "turn:turn.example:3478"},
		"TURN with half an account": {
			"MINI_HERMES_TURN_URLS": "turn:turn.example:3478", "MINI_HERMES_TURN_USERNAME": "user"},
		"not a TURN URL": {"MINI_HERMES_TURN_URLS": "https://turn.example", "MINI_HERMES_TURN_SECRET": "secret"},
		"not a STUN URL": {"MINI_HERMES_STUN_URLS": "stun.example:3478"},
	} {
		t.Run(name, func(t *testing.T) {
			clearEnvironment(t)
			for key, value := range environment {
				t.Setenv(key, value)
			}
			if _, err := loadExample(t); err == nil {
				t.Fatal("invalid configuration was accepted")
			}
		})
	}
}
