package social

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/daoquocdai/chat-api/internal/passwordreset"
	"github.com/jackc/pgx/v5"
)

// RetryDeletedAccountCleanup consumes a durable PostgreSQL job. Repeated scans
// cover reset requests already in flight when the deletion transaction commits.
func (h Handler) RetryDeletedAccountCleanup(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		if err := h.cleanupDeletedAccount(ctx); err != nil && ctx.Err() == nil {
			log.Print("account reset cleanup will be retried")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (h Handler) cleanupDeletedAccount(ctx context.Context) error {
	return pgx.BeginFunc(ctx, h.Pool, func(tx pgx.Tx) error {
		var user string
		var expired bool
		err := tx.QueryRow(ctx, `SELECT user_id::text, retry_until <= now() FROM deleted_account_cleanup WHERE next_attempt <= now() ORDER BY next_attempt LIMIT 1 FOR UPDATE SKIP LOCKED`).Scan(&user, &expired)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		attempt, cancel := context.WithTimeout(ctx, 5*time.Second)
		err = passwordreset.CleanupUser(attempt, h.Redis, user)
		cancel()
		if err != nil {
			_, updateErr := tx.Exec(ctx, `UPDATE deleted_account_cleanup SET next_attempt=now()+interval '30 seconds' WHERE user_id=$1`, user)
			return updateErr
		}
		if expired {
			_, err = tx.Exec(ctx, `DELETE FROM deleted_account_cleanup WHERE user_id=$1`, user)
		} else {
			_, err = tx.Exec(ctx, `UPDATE deleted_account_cleanup SET next_attempt=now()+interval '10 seconds' WHERE user_id=$1`, user)
		}
		return err
	})
}
