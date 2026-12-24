package wsticket

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"time"

	"github.com/google/uuid"
)

var ErrInvalidTicket = errors.New("invalid or expired WebSocket ticket")
var ErrInvalidUser = errors.New("invalid user ID")

// Identity is the login a ticket was issued to. The gateway keeps checking the
// session, so logging out also closes its sockets.
type Identity struct {
	UserID    string `json:"user_id"`
	SessionID string `json:"session_id"`
}

func (i Identity) canonical() (Identity, error) {
	user, err := uuid.Parse(i.UserID)
	if err != nil {
		return Identity{}, err
	}
	session, err := uuid.Parse(i.SessionID)
	if err != nil {
		return Identity{}, err
	}
	return Identity{UserID: user.String(), SessionID: session.String()}, nil
}

type Repository interface {
	Store(ctx context.Context, ticket string, identity Identity, ttl time.Duration) (bool, error)
	Consume(ctx context.Context, ticket string) (Identity, error)
}

type Service struct {
	repository Repository
	ttl        time.Duration
}

func NewService(repository Repository, ttl time.Duration) *Service {
	return &Service{repository: repository, ttl: ttl}
}

func (s *Service) Issue(ctx context.Context, identity Identity) (string, error) {
	identity, err := identity.canonical()
	if err != nil {
		return "", ErrInvalidUser
	}
	for range 3 {
		var bytes [32]byte
		if _, err := rand.Read(bytes[:]); err != nil {
			return "", err
		}
		ticket := base64.RawURLEncoding.EncodeToString(bytes[:])
		stored, err := s.repository.Store(ctx, ticket, identity, s.ttl)
		if err != nil {
			return "", err
		}
		if stored {
			return ticket, nil
		}
	}
	return "", errors.New("could not allocate WebSocket ticket")
}

func (s *Service) Consume(ctx context.Context, ticket string) (Identity, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(ticket)
	if err != nil || len(decoded) != 32 || base64.RawURLEncoding.EncodeToString(decoded) != ticket {
		return Identity{}, ErrInvalidTicket
	}
	identity, err := s.repository.Consume(ctx, ticket)
	if err != nil {
		return Identity{}, err
	}
	identity, err = identity.canonical()
	if err != nil {
		return Identity{}, ErrInvalidTicket
	}
	return identity, nil
}
