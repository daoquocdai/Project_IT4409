package call

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"strings"
	"testing"
)

func TestICEServersIssueTemporaryTURNToken(t *testing.T) {
	h := &Handler{TURNURLs: []string{"turn:turn.example:3478"}, TURNSecret: "test-only-secret"}
	servers := h.iceServers("user-123")
	if len(servers) != 2 {
		t.Fatalf("got %d servers", len(servers))
	}
	username, ok := servers[1]["username"].(string)
	if !ok || !strings.HasSuffix(username, ":user-123") {
		t.Fatal("missing user in TURN username")
	}
	mac := hmac.New(sha1.New, []byte(h.TURNSecret))
	_, _ = mac.Write([]byte(username))
	if servers[1]["credential"] != base64.StdEncoding.EncodeToString(mac.Sum(nil)) {
		t.Fatal("TURN credential mismatch")
	}
	if len((&Handler{}).iceServers("user")) != 1 {
		t.Fatal("local configuration must still offer STUN")
	}
}
