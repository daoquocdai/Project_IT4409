package gateway

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func dialTicket(t *testing.T, server *httptest.Server) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	return websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"?ticket=valid-ticket", nil)
}

func TestRevokedSessionLosesItsSocket(t *testing.T) {
	hub := NewHub()
	var active atomic.Bool
	active.Store(true)
	handler := NewHandler(hub, nil, presenceTickets{}, nil)
	handler.checkInterval = 10 * time.Millisecond
	handler.SessionActive = func(_ context.Context, userID, sessionID string) (bool, error) {
		if userID != testPeerID || sessionID != testPeerID {
			t.Errorf("checked %q/%q instead of the ticket's login", userID, sessionID)
		}
		return active.Load(), nil
	}
	server := httptest.NewServer(handler)
	defer server.Close()
	defer func() { <-hub.Stop() }()
	conn, _, err := dialTicket(t, server)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if _, _, err := conn.Read(ctx); err != nil {
		t.Fatalf("active session was refused: %v", err)
	}
	active.Store(false)
	for err == nil {
		_, _, err = conn.Read(ctx)
	}
	if ctx.Err() != nil {
		t.Fatal("socket stayed open after logout")
	}
	if refused, response, err := dialTicket(t, server); err == nil {
		_ = refused.CloseNow()
		t.Fatal("revoked session opened a new socket")
	} else if response == nil || response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked session: %v", err)
	}
}

func TestDispatchTyping(t *testing.T) {
	hub := NewHub()
	peer := &client{userID: testPeerID, send: make(chan []byte, 1), done: make(chan struct{})}
	sender := &client{userID: testReaderID, send: make(chan []byte, 1), done: make(chan struct{})}
	hub.clients[testPeerID] = map[*client]struct{}{peer: {}}
	hub.clients[testReaderID] = map[*client]struct{}{sender: {}}
	if err := hub.dispatchTyping(`{"thread_id":"` + testThreadID + `","sender_id":"` + testReaderID + `","recipient_ids":["` + testPeerID + `"]}`); err != nil {
		t.Fatal(err)
	}
	var got map[string]string
	if err := json.Unmarshal(<-peer.send, &got); err != nil {
		t.Fatal(err)
	}
	if got["type"] != "typing" || got["thread_id"] != testThreadID || got["sender_id"] != testReaderID || got["recipient_id"] != testPeerID {
		t.Fatalf("frame = %v", got)
	}
	if len(sender.send) != 0 {
		t.Fatal("the person typing was notified")
	}
	if err := hub.dispatchTyping(`{"thread_id":"x"}`); err == nil {
		t.Fatal("invalid event was accepted")
	}
}
