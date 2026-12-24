package call

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestICEServers(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	stun := []string{"stun:stun.example:3478"}
	turn := []string{"turn:turn.example:3478"}
	for name, test := range map[string]struct {
		ice  ICE
		want []ICEServer
	}{
		"nothing configured": {ICE{}, []ICEServer{}},
		"STUN only":          {ICE{STUNURLs: stun}, []ICEServer{{URLs: stun}}},
		"fixed TURN account": {ICE{STUNURLs: stun, TURNURLs: turn, TURNUsername: "user", TURNCredential: "pass"},
			[]ICEServer{{URLs: stun}, {URLs: turn, Username: "user", Credential: "pass"}}},
		// printf '1700043200:alice' | openssl dgst -sha1 -hmac secret -binary | base64
		"TURN shared secret": {ICE{TURNURLs: turn, TURNSecret: "secret"},
			[]ICEServer{{URLs: turn, Username: "1700043200:alice", Credential: "k0Fu8B+FqUB1Gp7BXoGFUvcGzLI="}}},
	} {
		if got := test.ice.Servers("alice", now); !reflect.DeepEqual(got, test.want) {
			t.Errorf("%s: %+v, want %+v", name, got, test.want)
		}
	}
}

func TestCallSystemContent(t *testing.T) {
	start := time.Unix(1_700_000_000, 0)
	at := func(seconds int) *time.Time { value := start.Add(time.Duration(seconds) * time.Second); return &value }
	for _, test := range []struct {
		call Call
		want string
	}{
		{Call{MediaType: "audio", EndReason: "missed"}, "Cuộc gọi thoại nhỡ"},
		{Call{MediaType: "video", EndReason: "rejected"}, "Cuộc gọi video đã bị từ chối"},
		{Call{MediaType: "audio", EndReason: "cancelled"}, "Cuộc gọi thoại đã bị hủy"},
		{Call{MediaType: "video", EndReason: "failed"}, "Cuộc gọi video không thể kết nối"},
		{Call{MediaType: "audio", EndReason: "completed", ConnectedAt: at(0), EndedAt: at(125)}, "02:05"},
		{Call{MediaType: "audio", EndReason: "completed", ConnectedAt: at(5), EndedAt: at(0)}, "00:00"},
		{Call{MediaType: "audio", EndReason: "completed"}, "00:00"},
	} {
		if got := callSystemContent(test.call); !strings.HasSuffix(got, test.want) {
			t.Errorf("%+v: %q, want suffix %q", test.call, got, test.want)
		}
	}
}
