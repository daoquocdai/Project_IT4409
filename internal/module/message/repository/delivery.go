package repository

import (
	"context"

	"github.com/daoquocdai/chat-api/internal/module/message/model"
	"github.com/jackc/pgx/v5"
)

// Claim a bounded batch. A crashed publisher releases its lease automatically.
func (r *PostgresRepository) ClaimDelivery(ctx context.Context) ([]model.Message, error) {
	rows, err := r.pool.Query(ctx, `WITH claimed AS (
        UPDATE message_delivery_queue SET retry_at=NOW()+interval '30 seconds'
        WHERE message_id IN (SELECT message_id FROM message_delivery_queue
         WHERE retry_at<=NOW() ORDER BY retry_at LIMIT 10 FOR UPDATE SKIP LOCKED)
        RETURNING message_id)
        SELECT m.id,m.external_id::text,t.external_id::text,t.kind,u.external_id::text,
               m.seq,m.kind,m.content_format,m.content,COALESCE(m.reply_to::text,''),m.created_at,m.revision
        FROM claimed c JOIN messages m ON m.id=c.message_id JOIN threads t ON t.id=m.thread_id
        JOIN users u ON u.id=m.sender_id WHERE m.recalled_at IS NULL ORDER BY m.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (model.Message, error) {
		var m model.Message
		err := row.Scan(&m.ID, &m.ExternalID, &m.ThreadExternalID, &m.ThreadKind, &m.SenderExternalID, &m.Seq, &m.Kind, &m.ContentFormat, &m.Content, &m.ReplyTo, &m.CreatedAt, &m.Revision)
		return m, err
	})
}

func (r *PostgresRepository) ConfirmDelivery(ctx context.Context, id int64) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM message_delivery_queue WHERE message_id=$1`, id)
	return err
}
