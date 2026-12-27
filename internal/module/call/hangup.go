package call

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// HangUp ends whatever call the user is in, for example because the account was
// deleted. It does nothing when the user is not in a call.
func (r *Repository) HangUp(ctx context.Context, actor string) error {
	var direct, group, session, device *string
	err := r.pool.QueryRow(ctx, `SELECT c.external_id::text,gc.external_id::text,s.external_id::text,s.device_id::text
 FROM active_call_users a JOIN users u ON u.id=a.user_id
 LEFT JOIN calls c ON c.id=a.call_id
 LEFT JOIN group_calls gc ON gc.id=a.group_call_id
 LEFT JOIN group_call_sessions s ON s.call_id=gc.id AND s.user_id=u.id AND s.status IN ('joining','ready')
 WHERE u.external_id=$1`, actor).Scan(&direct, &group, &session, &device)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if direct != nil {
		_, err = r.Transition(ctx, actor, *direct, "end", "")
	} else if group != nil && session != nil && device != nil {
		_, err = r.LeaveGroupCall(ctx, actor, *group, *session, *device)
	}
	return err
}
