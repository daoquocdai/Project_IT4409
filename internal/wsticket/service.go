package wsticket

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

var ErrInvalidTicket = errors.New("invalid or expired WebSocket ticket")
var ErrInvalidUser = errors.New("invalid user ID")

type Repository interface {
	Store(ctx context.Context, ticket, userID string, ttl time.Duration) (bool, error)
	Consume(ctx context.Context, ticket string) (string, error)
}

type Service struct {
	repository Repository
	ttl        time.Duration
}

func NewService(repository Repository, ttl time.Duration) *Service {
	return &Service{repository: repository, ttl: ttl}
}

func (s *Service) Issue(ctx context.Context, userID string) (string, error) {
	return s.IssueWithVersion(ctx, userID, 0)
}

func (s *Service) IssueWithVersion(ctx context.Context, userID string, version int64) (string, error) {
	parsed, err := uuid.Parse(userID)
	if err != nil || version < 0 {
		return "", ErrInvalidUser
	}
	for range 3 {
		var bytes [32]byte
		if _, err := rand.Read(bytes[:]); err != nil {
			return "", err
		}
		ticket := base64.RawURLEncoding.EncodeToString(bytes[:])
		stored, err := s.repository.Store(ctx, ticket, fmt.Sprintf("%s|%d", parsed.String(), version), s.ttl)
		if err != nil {
			return "", err
		}
		if stored {
			return ticket, nil
		}
	}
	return "", errors.New("could not allocate WebSocket ticket")
}

func (s *Service) Consume(ctx context.Context, ticket string) (string, error) {
	userID, _, err := s.ConsumeWithVersion(ctx, ticket)
	return userID, err
}

func (s *Service) ConsumeWithVersion(ctx context.Context, ticket string) (string, int64, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(ticket)
	if err != nil || len(decoded) != 32 || base64.RawURLEncoding.EncodeToString(decoded) != ticket {
		return "", 0, ErrInvalidTicket
	}
	userID, err := s.repository.Consume(ctx, ticket)
	if err != nil {
		return "", 0, err
	}
	parts := strings.Split(userID, "|")
	if len(parts) > 2 {
		return "", 0, ErrInvalidTicket
	}
	version := int64(0)
	if len(parts) == 2 {
		version, err = strconv.ParseInt(parts[1], 10, 64)
		if err != nil || version < 0 {
			return "", 0, ErrInvalidTicket
		}
	}
	parsed, err := uuid.Parse(parts[0])
	if err != nil {
		return "", 0, ErrInvalidTicket
	}
	return parsed.String(), version, nil
}
