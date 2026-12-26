package gateway

import (
	"context"
	"log"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// ListenRevocations uses its own PostgreSQL connection so each gateway instance
// receives committed account revocations. Periodic session checks are fallback.
func ListenRevocations(ctx context.Context, databaseURL string, hub *Hub) {
	for ctx.Err() == nil {
		conn, err := pgx.Connect(ctx, databaseURL)
		if err == nil {
			_, err = conn.Exec(ctx, `LISTEN mini_hermes_account_revoked`)
			for err == nil && ctx.Err() == nil {
				var notification *pgconn.Notification
				notification, err = conn.WaitForNotification(ctx)
				if err == nil {
					id, parseErr := uuid.Parse(notification.Payload)
					if parseErr == nil && id != uuid.Nil {
						hub.CloseUser(id.String())
					}
				}
			}
			_ = conn.Close(context.Background())
		}
		if ctx.Err() != nil {
			return
		}
		log.Print("account revocation listener disconnected; retrying")
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		}
	}
}
