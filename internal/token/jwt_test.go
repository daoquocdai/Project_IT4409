package token

import (
	"testing"
	"time"
)

func TestSignedSessionVersion(t *testing.T) {
	jwt, err := NewJWT("test-only-secret", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	value, err := jwt.CreateWithVersion("user", 3)
	if err != nil {
		t.Fatal(err)
	}
	user, version, err := jwt.VerifyWithVersion(value)
	if err != nil || user != "user" || version != 3 {
		t.Fatal("session version not preserved")
	}
	old, err := jwt.Create("user")
	if err != nil {
		t.Fatal(err)
	}
	_, version, err = jwt.VerifyWithVersion(old)
	if err != nil || version != 0 {
		t.Fatal("old session should use version zero")
	}
	if _, err := jwt.CreateWithVersion("user", -1); err == nil {
		t.Fatal("negative version accepted")
	}
}
