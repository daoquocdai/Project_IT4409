package gateway

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/daoquocdai/chat-api/internal/wsticket"
	"github.com/google/uuid"
)

type TicketConsumer interface {
	Consume(ctx context.Context, ticket string) (wsticket.Identity, error)
}

type Handler struct {
	// SessionActive reports whether an account and its login may still be connected.
	SessionActive func(ctx context.Context, userID, sessionID string) (bool, error)
	checkInterval time.Duration
	hub           *Hub
	jwt           *token.JWT
	tickets       TicketConsumer
	origins       []string
}

func NewHandler(hub *Hub, jwt *token.JWT, tickets TicketConsumer, origins []string) *Handler {
	return &Handler{checkInterval: 5 * time.Second, hub: hub, jwt: jwt, tickets: tickets, origins: origins}
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !h.hub.begin() {
		http.Error(w, "gateway shutting down", http.StatusServiceUnavailable)
		return
	}
	defer h.hub.wg.Done()
	ctx, cancel := context.WithCancel(r.Context())
	stopCancel := context.AfterFunc(h.hub.ctx, cancel)
	defer stopCancel()
	defer cancel()
	r = r.WithContext(ctx)
	identity, err := h.authenticate(r)
	if err != nil {
		if errors.Is(err, wsticket.ErrInvalidTicket) || errors.Is(err, errUnauthorized) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
		} else {
			http.Error(w, "WebSocket authentication temporarily unavailable", http.StatusServiceUnavailable)
		}
		return
	}
	parsedID, err := uuid.Parse(identity.UserID)
	if err != nil || parsedID == uuid.Nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if h.SessionActive != nil {
		active, checkErr := h.SessionActive(ctx, identity.UserID, identity.SessionID)
		if checkErr != nil {
			http.Error(w, "temporarily unavailable", 503)
			return
		}
		if !active {
			http.Error(w, "unauthorized", 401)
			return
		}
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: h.origins})
	if err != nil {
		return
	}
	client := h.hub.add(parsedID.String(), conn)
	if client == nil {
		_ = conn.CloseNow()
		return
	}
	closed := conn.CloseRead(ctx).Done()
	if h.SessionActive == nil {
		<-closed
	} else {
		ticker := time.NewTicker(h.checkInterval)
		defer ticker.Stop()
	watch:
		for {
			select {
			case <-closed:
				break watch
			case <-ticker.C:
				active, err := h.SessionActive(ctx, identity.UserID, identity.SessionID)
				if err != nil || !active {
					_ = conn.CloseNow()
					break watch
				}
			}
		}
	}
	h.hub.remove(client)
}

var errUnauthorized = errors.New("unauthorized")

func (h *Handler) authenticate(r *http.Request) (wsticket.Identity, error) {
	if header := r.Header.Get("Authorization"); header != "" {
		parts := strings.Fields(header)
		if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
			return wsticket.Identity{}, errUnauthorized
		}
		session, err := h.jwt.Verify(parts[1])
		if err != nil {
			return wsticket.Identity{}, errUnauthorized
		}
		return wsticket.Identity{UserID: session.UserID, SessionID: session.ID}, nil
	}
	if h.tickets == nil {
		return wsticket.Identity{}, errUnauthorized
	}
	ticket := r.URL.Query().Get("ticket")
	if ticket == "" {
		return wsticket.Identity{}, errUnauthorized
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	return h.tickets.Consume(ctx, ticket)
}
