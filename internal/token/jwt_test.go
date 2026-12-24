package token

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

const userID = "11111111-1111-4111-8111-111111111111"

func newJWT(t *testing.T, secret string) *JWT {
	t.Helper()
	manager, err := NewJWT(secret, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	return manager
}

// signed builds a correctly signed token around arbitrary claims.
func signed(t *testing.T, manager *JWT, header, payload any) string {
	t.Helper()
	var parts []string
	for _, value := range []any{header, payload} {
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		parts = append(parts, base64.RawURLEncoding.EncodeToString(encoded))
	}
	unsigned := strings.Join(parts, ".")
	return unsigned + "." + base64.RawURLEncoding.EncodeToString(manager.sign(unsigned))
}

func TestCreateGivesEveryLoginItsOwnSession(t *testing.T) {
	manager := newJWT(t, "secret")
	seen := map[string]bool{}
	for range 3 {
		value, err := manager.Create(userID)
		if err != nil {
			t.Fatal(err)
		}
		session, err := manager.Verify(value)
		if err != nil {
			t.Fatal(err)
		}
		if session.UserID != userID || time.Until(session.ExpiresAt) > time.Hour || time.Until(session.ExpiresAt) < 59*time.Minute {
			t.Fatalf("session = %+v", session)
		}
		if _, err := uuid.Parse(session.ID); err != nil || seen[session.ID] {
			t.Fatalf("session ID %q is not a fresh UUID", session.ID)
		}
		seen[session.ID] = true
	}
}

func TestVerifyRejectsUntrustedTokens(t *testing.T) {
	manager := newJWT(t, "secret")
	good := header{Algorithm: "HS256", Type: "JWT"}
	now := time.Now().Unix()
	valid := claims{ID: uuid.NewString(), Subject: userID, IssuedAt: now, ExpiresAt: now + 60}
	if _, err := manager.Verify(signed(t, manager, good, valid)); err != nil {
		t.Fatalf("baseline token rejected: %v", err)
	}
	change := func(edit func(*claims)) claims { copy := valid; edit(&copy); return copy }
	value := signed(t, manager, good, valid)
	parts := strings.Split(value, ".")
	forged, _ := json.Marshal(change(func(c *claims) { c.Subject = "22222222-2222-4222-8222-222222222222" }))
	for name, test := range map[string]struct {
		value string
		want  error
	}{
		"empty":            {"", ErrInvalidToken},
		"other secret":     {signed(t, newJWT(t, "other"), good, valid), ErrInvalidToken},
		"changed claims":   {parts[0] + "." + base64.RawURLEncoding.EncodeToString(forged) + "." + parts[2], ErrInvalidToken},
		"missing sig":      {parts[0] + "." + parts[1] + ".", ErrInvalidToken},
		"alg none":         {signed(t, manager, header{Algorithm: "none", Type: "JWT"}, valid), ErrInvalidToken},
		"no session ID":    {signed(t, manager, good, change(func(c *claims) { c.ID = "" })), ErrInvalidToken},
		"no subject":       {signed(t, manager, good, change(func(c *claims) { c.Subject = "" })), ErrInvalidToken},
		"expired":          {signed(t, manager, good, change(func(c *claims) { c.IssuedAt, c.ExpiresAt = now-60, now-1 })), ErrExpiredToken},
		"expiry not later": {signed(t, manager, good, change(func(c *claims) { c.ExpiresAt = c.IssuedAt })), ErrInvalidToken},
	} {
		if session, err := manager.Verify(test.value); !errors.Is(err, test.want) || session != (Session{}) {
			t.Errorf("%s: session=%+v err=%v, want %v", name, session, err, test.want)
		}
	}
}
