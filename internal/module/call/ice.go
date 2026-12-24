package call

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"strconv"
	"time"
)

// Credentials only have to be valid when the relay is allocated, but a long call
// that changes network allocates again.
const turnCredentialLifetime = 12 * time.Hour

type ICE struct {
	STUNURLs, TURNURLs                       []string
	TURNSecret, TURNUsername, TURNCredential string
}

type ICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

// Servers returns the RTCPeerConnection configuration for one user.
func (i ICE) Servers(userID string, now time.Time) []ICEServer {
	servers := []ICEServer{}
	if len(i.STUNURLs) > 0 {
		servers = append(servers, ICEServer{URLs: i.STUNURLs})
	}
	if len(i.TURNURLs) == 0 {
		return servers
	}
	username, credential := i.TURNUsername, i.TURNCredential
	if i.TURNSecret != "" {
		// TURN REST API scheme, coturn's use-auth-secret. SHA-1 is part of the protocol.
		username = strconv.FormatInt(now.Add(turnCredentialLifetime).Unix(), 10) + ":" + userID
		mac := hmac.New(sha1.New, []byte(i.TURNSecret))
		_, _ = mac.Write([]byte(username))
		credential = base64.StdEncoding.EncodeToString(mac.Sum(nil))
	}
	return append(servers, ICEServer{URLs: i.TURNURLs, Username: username, Credential: credential})
}
