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
	Consume(ctx context.Context, ticket string) (string, error)
}

type Handler struct {
	AccountActive  func(context.Context, string) (bool, error)
	AccountSession func(context.Context, string, int64) (bool, error)
	hub            *Hub
	jwt            *token.JWT
	tickets        TicketConsumer
	origins        []string
}

func NewHandler(hub *Hub, jwt *token.JWT, tickets TicketConsumer, origins []string) *Handler {
	return &Handler{hub: hub, jwt: jwt, tickets: tickets, origins: origins}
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
	userID, version, err := h.authenticate(r)
	if err != nil {
		if errors.Is(err, wsticket.ErrInvalidTicket) || errors.Is(err, errUnauthorized) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
		} else {
			http.Error(w, "WebSocket authentication temporarily unavailable", http.StatusServiceUnavailable)
		}
		return
	}
	parsedID, err := uuid.Parse(userID)
	if err != nil || parsedID == uuid.Nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	check := func() (bool, error) {
		if h.AccountSession != nil {
			return h.AccountSession(ctx, userID, version)
		}
		if h.AccountActive != nil {
			return h.AccountActive(ctx, userID)
		}
		return true, nil
	}
	if h.AccountActive != nil || h.AccountSession != nil {
		active, checkErr := check()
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
	if h.AccountActive != nil || h.AccountSession != nil {
		active, checkErr := check()
		if checkErr != nil || !active {
			h.hub.remove(client)
			return
		}
	}
	closed := conn.CloseRead(ctx).Done()
	if h.AccountActive == nil && h.AccountSession == nil {
		<-closed
	} else {
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()
	watch:
		for {
			select {
			case <-closed:
				break watch
			case <-ticker.C:
				active, err := check()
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

func (h *Handler) authenticate(r *http.Request) (string, int64, error) {
	if header := r.Header.Get("Authorization"); header != "" {
		parts := strings.Fields(header)
		if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
			return "", 0, errUnauthorized
		}
		userID, version, err := h.jwt.VerifyWithVersion(parts[1])
		if err != nil {
			return "", 0, errUnauthorized
		}
		return userID, version, nil
	}
	if h.tickets == nil {
		return "", 0, errUnauthorized
	}
	ticket := r.URL.Query().Get("ticket")
	if ticket == "" {
		return "", 0, errUnauthorized
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if consumer, ok := h.tickets.(interface {
		ConsumeWithVersion(context.Context, string) (string, int64, error)
	}); ok {
		return consumer.ConsumeWithVersion(ctx, ticket)
	}
	userID, err := h.tickets.Consume(ctx, ticket)
	return userID, 0, err
}
