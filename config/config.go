package config

import (
	"errors"
	"log"
	"net"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
	"go.yaml.in/yaml/v3"
)

// Config holds the runtime configuration shared by the HTTP API server and the
// WebSocket gateway. Values loaded from YAML can be overridden by environment
// variables in container deployments.
type Config struct {
	HTTPAddress   string        `yaml:"http_address"`
	WSAddress     string        `yaml:"ws_address"`
	WSPublicURL   string        `yaml:"ws_public_url"`
	WSOrigins     []string      `yaml:"ws_allowed_origins"`
	WSTicketTTL   time.Duration `yaml:"ws_ticket_ttl"`
	DatabaseURL   string        `yaml:"database_url"`
	AttachmentDir string        `yaml:"attachment_dir"`
	TURNURLs      []string      `yaml:"turn_urls"`
	TURNSecret    string        `yaml:"turn_secret"`
	Auth          AuthConfig    `yaml:"auth"`
	Redis         RedisConfig   `yaml:"redis"`
	Email         EmailConfig   `yaml:"email"`
}

// EmailConfig holds Gmail OAuth credentials and the secret used for OTP HMACs.
type EmailConfig struct {
	From         string `yaml:"from"`
	ClientID     string `yaml:"client_id"`
	ClientSecret string `yaml:"client_secret"`
	RefreshToken string `yaml:"refresh_token"`
	OTPSecret    string `yaml:"otp_secret"`
	// TestURL sends mail through a local fake Gmail service instead of Google.
	// Leave it empty everywhere except local trials and automated tests.
	TestURL string `yaml:"test_url"`
}

// LoadGateway reads the shared config without requiring a PostgreSQL URL or API port.
// Both processes therefore use the same JWT secret and Redis stream, and ws_address
// must differ from http_address.
func LoadGateway(path string) (Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}
	var cfg Config
	if err := yaml.Unmarshal(data, &cfg); err != nil {
		return Config{}, err
	}
	applyEnvironment(&cfg)
	if port := strings.TrimSpace(os.Getenv("PORT")); port != "" {
		cfg.WSAddress = net.JoinHostPort("", port)
	}
	applyWSDefaults(&cfg)
	if cfg.WSAddress == cfg.HTTPAddress && os.Getenv("PORT") == "" {
		return Config{}, errors.New("ws_address must differ from http_address")
	}
	if err := validateShared(cfg); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

// AuthConfig defines JWT signing parameters used to issue and verify session tokens.
type AuthConfig struct {
	JWTSecret string        `yaml:"jwt_secret"`
	JWTTTL    time.Duration `yaml:"jwt_ttl"`
}

// publicJWTSecrets are the example values committed to the public repository.
// Anyone who has read them can sign a valid token for any account.
var publicJWTSecrets = []string{
	"replace-with-a-long-random-secret",
	"local-development-only-change-before-production-32-bytes",
}

// PublicSecret reports whether tokens are signed with a secret published in Git.
func (a AuthConfig) PublicSecret() bool {
	return slices.Contains(publicJWTSecrets, a.JWTSecret)
}

// WarnPublicSecret makes an unsafe deployment visible in the service log.
func (a AuthConfig) WarnPublicSecret() {
	if a.PublicSecret() {
		log.Print("SECURITY WARNING: the JWT secret is the example value published in the repository, so anyone can sign in as any user. Set MINI_HERMES_JWT_SECRET to the same long random value on the API and the gateway. This is acceptable only on your own machine.")
	}
}

// RedisConfig configures the Redis connection and stream used for realtime event delivery.
type RedisConfig struct {
	URL            string        `yaml:"url"`
	Address        string        `yaml:"address"`
	Password       string        `yaml:"password"`
	Database       int           `yaml:"database"`
	Stream         string        `yaml:"stream"`
	PublishTimeout time.Duration `yaml:"publish_timeout"`
}

// Load reads and validates the full API server configuration from a YAML file,
// applying environment variable overrides and WebSocket defaults before validation.
func Load(path string) (Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}

	var cfg Config
	if err := yaml.Unmarshal(data, &cfg); err != nil {
		return Config{}, err
	}
	applyEnvironment(&cfg)
	if port := strings.TrimSpace(os.Getenv("PORT")); port != "" {
		cfg.HTTPAddress = net.JoinHostPort("", port)
	}
	applyWSDefaults(&cfg)

	if cfg.HTTPAddress == "" {
		return Config{}, errors.New("http_address is required")
	}

	if cfg.DatabaseURL == "" {
		return Config{}, errors.New("database_url is required")
	}
	if err := validateShared(cfg); err != nil {
		return Config{}, err
	}

	return cfg, nil
}

// applyEnvironment lets containers override the hostnames, attachment directory,
// and secrets from the development YAML without modifying the config file at runtime.
func applyEnvironment(cfg *Config) {
	// EMAIL_FROM is the preferred name; GMAIL_SENDER remains compatible with existing deployments.
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_EMAIL_FROM")); value != "" {
		cfg.Email.From = value
	} else if value := strings.TrimSpace(os.Getenv("MINI_HERMES_GMAIL_SENDER")); value != "" {
		cfg.Email.From = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_GMAIL_CLIENT_ID")); value != "" {
		cfg.Email.ClientID = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_GMAIL_CLIENT_SECRET")); value != "" {
		cfg.Email.ClientSecret = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_GMAIL_REFRESH_TOKEN")); value != "" {
		cfg.Email.RefreshToken = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_OTP_SECRET")); value != "" {
		cfg.Email.OTPSecret = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_GMAIL_TEST_URL")); value != "" {
		cfg.Email.TestURL = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_REDIS_URL")); value != "" {
		cfg.Redis.URL = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_WS_PUBLIC_URL")); value != "" {
		cfg.WSPublicURL = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_WS_ALLOWED_ORIGINS")); value != "" {
		cfg.WSOrigins = splitList(value)
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_TURN_URLS")); value != "" {
		cfg.TURNURLs = splitList(value)
	}
	if value := os.Getenv("MINI_HERMES_TURN_SECRET"); value != "" {
		cfg.TURNSecret = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_DATABASE_URL")); value != "" {
		cfg.DatabaseURL = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_REDIS_ADDRESS")); value != "" {
		cfg.Redis.Address = value
	}
	if value := os.Getenv("MINI_HERMES_REDIS_PASSWORD"); value != "" {
		cfg.Redis.Password = value
	}
	if value := strings.TrimSpace(os.Getenv("MINI_HERMES_JWT_SECRET")); value != "" {
		cfg.Auth.JWTSecret = value
	}
	if value := strings.TrimSpace(os.Getenv("ATTACHMENT_DIR")); value != "" {
		cfg.AttachmentDir = value
	}
}

// RedisOptions supports a managed Redis URL (including rediss:// TLS), or
// retains the local address/password settings used by Docker Compose.
func (r RedisConfig) RedisOptions() (*redis.Options, error) {
	var options *redis.Options
	var err error
	if r.URL != "" {
		options, err = redis.ParseURL(r.URL)
		if err != nil {
			return nil, err
		}
	} else {
		options = &redis.Options{Addr: r.Address, Password: r.Password, DB: r.Database}
	}
	options.DialTimeout, options.ReadTimeout, options.WriteTimeout = r.PublishTimeout, r.PublishTimeout, r.PublishTimeout
	options.ContextTimeoutEnabled = true
	return options, nil
}

func splitList(value string) []string {
	var values []string
	for _, item := range strings.Split(value, ",") {
		if item = strings.TrimSpace(item); item != "" {
			values = append(values, item)
		}
	}
	return values
}

// validateShared checks settings required by both the API server and the WebSocket gateway.
func validateShared(cfg Config) error {
	if (len(cfg.TURNURLs) > 0) != (cfg.TURNSecret != "") {
		return errors.New("TURN URLs and secret must both be configured")
	}
	for _, value := range cfg.TURNURLs {
		if !strings.HasPrefix(value, "turn:") && !strings.HasPrefix(value, "turns:") {
			return errors.New("TURN URL must use turn: or turns:")
		}
	}
	parsedURL, err := url.Parse(cfg.WSPublicURL)
	if err != nil || (parsedURL.Scheme != "ws" && parsedURL.Scheme != "wss") || parsedURL.Host == "" || parsedURL.User != nil || parsedURL.RawQuery != "" || parsedURL.Fragment != "" {
		return errors.New("ws_public_url must be a ws/wss URL without credentials, query or fragment")
	}
	if cfg.WSTicketTTL < time.Second || cfg.WSTicketTTL > time.Minute {
		return errors.New("ws_ticket_ttl must be between one second and one minute")
	}
	if cfg.Auth.JWTSecret == "" {
		return errors.New("auth.jwt_secret is required")
	}
	if cfg.Auth.JWTTTL < time.Second {
		return errors.New("auth.jwt_ttl must be at least one second")
	}
	if strings.TrimSpace(cfg.Redis.Address) == "" && cfg.Redis.URL == "" {
		return errors.New("redis.address is required")
	}
	if cfg.Redis.Database < 0 {
		return errors.New("redis.database must not be negative")
	}
	if strings.TrimSpace(cfg.Redis.Stream) == "" {
		return errors.New("redis.stream is required")
	}
	if cfg.Redis.PublishTimeout <= 0 {
		return errors.New("redis.publish_timeout must be positive")
	}
	return nil
}

// applyWSDefaults fills in standard development defaults for attachment storage
// and WebSocket gateway settings when omitted from the YAML file.
func applyWSDefaults(cfg *Config) {
	if strings.TrimSpace(cfg.AttachmentDir) == "" {
		cfg.AttachmentDir = "data/attachments"
	}
	if strings.TrimSpace(cfg.WSAddress) == "" {
		cfg.WSAddress = ":8081"
	}
	if strings.TrimSpace(cfg.WSPublicURL) == "" {
		cfg.WSPublicURL = "ws://localhost:8081/ws"
	}
	if len(cfg.WSOrigins) == 0 {
		cfg.WSOrigins = []string{"localhost:8080", "127.0.0.1:8080"}
	}
	if cfg.WSTicketTTL == 0 {
		cfg.WSTicketTTL = 30 * time.Second
	}
}
