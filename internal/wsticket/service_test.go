package wsticket

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

type memoryRepository struct {
	mu     sync.Mutex
	values map[string]Identity
}

func (r *memoryRepository) Store(_ context.Context, ticket string, identity Identity, _ time.Duration) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.values[ticket]; ok {
		return false, nil
	}
	r.values[ticket] = identity
	return true, nil
}

func (r *memoryRepository) Consume(_ context.Context, ticket string) (Identity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	identity, ok := r.values[ticket]
	if !ok {
		return Identity{}, ErrInvalidTicket
	}
	delete(r.values, ticket)
	return identity, nil
}

func TestTicketIssueConsumeOnce(t *testing.T) {
	repository := &memoryRepository{values: make(map[string]Identity)}
	service := NewService(repository, 30*time.Second)
	identity := Identity{UserID: uuid.NewString(), SessionID: uuid.NewString()}
	ticket, err := service.Issue(context.Background(), identity)
	if err != nil {
		t.Fatal(err)
	}
	if ticket == identity.UserID || len(ticket) != 43 {
		t.Fatalf("ticket is not an opaque 32-byte token: %q", ticket)
	}
	got, err := service.Consume(context.Background(), ticket)
	if err != nil || got != identity {
		t.Fatalf("consume: %+v %v", got, err)
	}
	if _, err := service.Consume(context.Background(), ticket); !errors.Is(err, ErrInvalidTicket) {
		t.Fatalf("replayed ticket: %v", err)
	}
	if _, err := service.Consume(context.Background(), "not-a-ticket"); !errors.Is(err, ErrInvalidTicket) {
		t.Fatalf("malformed ticket: %v", err)
	}
}

func TestIssueRejectsNonUUIDSubject(t *testing.T) {
	service := NewService(&memoryRepository{values: make(map[string]Identity)}, 30*time.Second)
	for _, identity := range []Identity{
		{UserID: "alice", SessionID: uuid.NewString()},
		{UserID: uuid.NewString()}, // Without a session the socket could not be revoked.
	} {
		if _, err := service.Issue(context.Background(), identity); !errors.Is(err, ErrInvalidUser) {
			t.Fatalf("got %v", err)
		}
	}
}
