package gateway

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/daoquocdai/chat-api/internal/wsticket"
)

type sessionTickets struct {
	mu     sync.Mutex
	values map[string]string
}

func (r *sessionTickets) Store(_ context.Context, key, value string, _ time.Duration) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.values[key]; ok {
		return false, nil
	}
	r.values[key] = value
	return true, nil
}
func (r *sessionTickets) Consume(_ context.Context, key string) (string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	v, ok := r.values[key]
	if !ok {
		return "", wsticket.ErrInvalidTicket
	}
	delete(r.values, key)
	return v, nil
}

func TestWebSocketClosesAfterSessionVersionChanges(t *testing.T) {
	hub := NewHub()
	jwt, _ := token.NewJWT("session-test-secret", time.Hour)
	tickets := wsticket.NewService(&sessionTickets{values: make(map[string]string)}, 30*time.Second)
	handler := NewHandler(hub, jwt, tickets, nil)
	var current atomic.Int64
	current.Store(1)
	handler.AccountSession = func(_ context.Context, _ string, version int64) (bool, error) { return version == current.Load(), nil }
	server := httptest.NewServer(handler)
	defer server.Close()
	defer func() { <-hub.Stop() }()
	old, _ := jwt.CreateWithVersion(testPeerID, 1)
	oldTicket, err := tickets.IssueWithVersion(context.Background(), testPeerID, 1)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 9*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": []string{"Bearer " + old}}})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	current.Store(2)
	for {
		_, _, err = conn.Read(ctx)
		if err != nil {
			break
		}
	}
	if ctx.Err() != nil {
		t.Fatal("old socket remained open after revocation")
	}
	oldConn, response, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": []string{"Bearer " + old}}})
	if oldConn != nil {
		oldConn.CloseNow()
	}
	if err == nil || response == nil || response.StatusCode != 401 {
		t.Fatal("old session could reconnect")
	}
	oldConn, response, err = websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"?ticket="+oldTicket, nil)
	if oldConn != nil {
		oldConn.CloseNow()
	}
	if err == nil || response == nil || response.StatusCode != 401 {
		t.Fatal("old ticket could reconnect")
	}
	newToken, _ := jwt.CreateWithVersion(testPeerID, 2)
	newConn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": []string{"Bearer " + newToken}}})
	if err != nil {
		t.Fatal(err)
	}
	newConn.CloseNow()
}

func TestCloseUserClosesOnlyTheirSockets(t *testing.T) {
	hub := NewHub()
	jwt, _ := token.NewJWT("session-test-secret", time.Hour)
	handler := NewHandler(hub, jwt, nil, nil)
	server := httptest.NewServer(handler)
	defer server.Close()
	defer func() { <-hub.Stop() }()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	connect := func(user string) *websocket.Conn {
		credential, _ := jwt.CreateWithVersion(user, 0)
		c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": []string{"Bearer " + credential}}})
		if err != nil {
			t.Fatal(err)
		}
		// Dial returns before the server registers the socket. The presence
		// snapshot is queued on registration, so CloseUser can now see it.
		if _, _, err := c.Read(ctx); err != nil {
			t.Fatal(err)
		}
		return c
	}
	first, second, other := connect(testPeerID), connect(testPeerID), connect(testReaderID)
	defer first.CloseNow()
	defer second.CloseNow()
	defer other.CloseNow()
	hub.CloseUser(testPeerID)
	for _, conn := range []*websocket.Conn{first, second} {
		for {
			_, _, err := conn.Read(ctx)
			if err != nil {
				break
			}
		}
		if ctx.Err() != nil {
			t.Fatal("revoked socket remained open")
		}
	}
	hub.mu.RLock()
	remaining := len(hub.clients[testReaderID])
	hub.mu.RUnlock()
	if remaining != 1 {
		t.Fatal("another user's socket was closed")
	}
}
