package call

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"fmt"
	"time"
)

// iceServers issues coturn REST credentials; the shared secret never leaves the server.
func (h *Handler) iceServers(userID string) []map[string]any {
	servers := []map[string]any{{"urls": []string{"stun:stun.l.google.com:19302"}}}
	if len(h.TURNURLs) == 0 || h.TURNSecret == "" {
		return servers
	}
	username := fmt.Sprintf("%d:%s", time.Now().Add(time.Hour).Unix(), userID)
	mac := hmac.New(sha1.New, []byte(h.TURNSecret))
	_, _ = mac.Write([]byte(username))
	return append(servers, map[string]any{"urls": h.TURNURLs, "username": username, "credential": base64.StdEncoding.EncodeToString(mac.Sum(nil))})
}
