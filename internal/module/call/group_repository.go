package call

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
)

const groupCallSelect = `SELECT gc.id,gc.external_id::text,t.external_id::text,creator.external_id::text,creator.username,gc.media_type,gc.status,gc.version,gc.created_at,gc.ended_at
 FROM group_calls gc JOIN threads t ON t.id=gc.thread_id JOIN users creator ON creator.id=gc.created_by`

func scanGroupCall(row pgx.Row) (int64, GroupCall, error) {
	var internal int64
	var value GroupCall
	err := row.Scan(&internal, &value.ID, &value.ThreadID, &value.CreatedBy, &value.CreatorName, &value.MediaType, &value.Status, &value.Version, &value.CreatedAt, &value.EndedAt)
	return internal, value, err
}

func loadParticipants(ctx context.Context, q interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}, internal int64) ([]GroupParticipant, error) {
	rows, err := q.Query(ctx, `SELECT s.external_id::text,u.external_id::text,u.username,s.status FROM group_call_sessions s JOIN users u ON u.id=s.user_id WHERE s.call_id=$1 AND s.status IN ('joining','ready') ORDER BY s.joined_at,s.id`, internal)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []GroupParticipant{}
	for rows.Next() {
		var item GroupParticipant
		if err = rows.Scan(&item.SessionID, &item.UserID, &item.Name, &item.Status); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (r *Repository) CreateGroupCall(ctx context.Context, actor, thread, media string) (GroupCall, bool, error) {
	if media != "audio" && media != "video" {
		return GroupCall{}, false, ErrInvalid
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return GroupCall{}, false, err
	}
	defer tx.Rollback(ctx)
	var threadID, actorID int64
	err = tx.QueryRow(ctx, `SELECT t.id,u.id FROM threads t JOIN users u ON u.external_id=$1 JOIN participants p ON p.thread_id=t.id AND p.user_id=u.id AND p.left_seq IS NULL WHERE t.external_id=$2 AND t.kind='group' FOR UPDATE OF t`, actor, thread).Scan(&threadID, &actorID)
	if errors.Is(err, pgx.ErrNoRows) {
		return GroupCall{}, false, ErrForbidden
	}
	if err != nil {
		return GroupCall{}, false, err
	}
	internal, value, err := scanGroupCall(tx.QueryRow(ctx, groupCallSelect+` WHERE gc.thread_id=$1 AND gc.status='open' FOR UPDATE OF gc`, threadID))
	created := false
	if errors.Is(err, pgx.ErrNoRows) {
		err = tx.QueryRow(ctx, `INSERT INTO group_calls(thread_id,created_by,media_type) VALUES($1,$2,$3) RETURNING id`, threadID, actorID, media).Scan(&internal)
		if err != nil {
			return GroupCall{}, false, err
		}
		internal, value, err = scanGroupCall(tx.QueryRow(ctx, groupCallSelect+` WHERE gc.id=$1`, internal))
		if err != nil {
			return GroupCall{}, false, err
		}
		_, err = tx.Exec(ctx, `INSERT INTO group_call_events(call_id,event_type) VALUES($1,'group-call.started')`, internal)
		if err != nil {
			return GroupCall{}, false, err
		}
		created = true
	} else if err != nil {
		return GroupCall{}, false, err
	}
	value.Participants, err = loadParticipants(ctx, tx, internal)
	if err != nil {
		return GroupCall{}, false, err
	}
	if err = tx.Commit(ctx); err != nil {
		return GroupCall{}, false, err
	}
	return value, created, nil
}

func (r *Repository) ActiveGroupCall(ctx context.Context, actor, thread string) (GroupCall, bool, error) {
	internal, value, err := scanGroupCall(r.pool.QueryRow(ctx, groupCallSelect+`
		JOIN participants p ON p.thread_id=t.id AND p.left_seq IS NULL
		JOIN users me ON me.id=p.user_id
		WHERE t.external_id=$1 AND me.external_id=$2 AND gc.status='open'`, thread, actor))
	if errors.Is(err, pgx.ErrNoRows) {
		// A group that is visible to the viewer can be idle.
		var visible bool
		err = r.pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM threads t
			JOIN participants p ON p.thread_id=t.id AND p.left_seq IS NULL
			JOIN users me ON me.id=p.user_id
			WHERE t.external_id=$1 AND me.external_id=$2 AND t.kind='group'
		)`, thread, actor).Scan(&visible)
		if err != nil {
			return GroupCall{}, false, err
		}
		if !visible {
			return GroupCall{}, false, ErrNotFound
		}
		return GroupCall{}, false, nil
	}
	if err != nil {
		return GroupCall{}, false, err
	}
	value.Participants, err = loadParticipants(ctx, r.pool, internal)
	return value, true, err
}

func (r *Repository) GetGroupCall(ctx context.Context, actor, id string) (GroupCall, error) {
	internal, value, err := scanGroupCall(r.pool.QueryRow(ctx, groupCallSelect+` JOIN participants p ON p.thread_id=gc.thread_id AND p.left_seq IS NULL JOIN users me ON me.id=p.user_id WHERE gc.external_id=$1 AND me.external_id=$2`, id, actor))
	if errors.Is(err, pgx.ErrNoRows) {
		return GroupCall{}, ErrNotFound
	}
	if err != nil {
		return GroupCall{}, err
	}
	value.Participants, err = loadParticipants(ctx, r.pool, internal)
	return value, err
}

func (r *Repository) JoinGroupCall(ctx context.Context, actor, id, device string) (GroupJoin, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return GroupJoin{}, err
	}
	defer tx.Rollback(ctx)
	internal, value, err := scanGroupCall(tx.QueryRow(ctx, groupCallSelect+` WHERE gc.external_id=$1 FOR UPDATE OF gc`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return GroupJoin{}, ErrNotFound
	}
	if err != nil {
		return GroupJoin{}, err
	}
	if value.Status != "open" {
		return GroupJoin{}, ErrConflict
	}
	var userID int64
	err = tx.QueryRow(ctx, `SELECT u.id FROM users u JOIN participants p ON p.user_id=u.id JOIN group_calls gc ON gc.thread_id=p.thread_id WHERE u.external_id=$1 AND gc.id=$2 AND p.left_seq IS NULL`, actor, internal).Scan(&userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return GroupJoin{}, ErrForbidden
	}
	if err != nil {
		return GroupJoin{}, err
	}
	var sessionID, activeDevice string
	err = tx.QueryRow(ctx, `SELECT external_id::text,device_id::text FROM group_call_sessions WHERE call_id=$1 AND user_id=$2 AND status IN ('joining','ready')`, internal, userID).Scan(&sessionID, &activeDevice)
	if err == nil {
		if activeDevice != device {
			return GroupJoin{}, ErrBusy
		}
		_, err = tx.Exec(ctx, `UPDATE group_call_sessions SET last_seen_at=NOW() WHERE external_id=$1`, sessionID)
	} else if errors.Is(err, pgx.ErrNoRows) {
		var count int
		if err = tx.QueryRow(ctx, `SELECT COUNT(*) FROM group_call_sessions WHERE call_id=$1 AND status IN ('joining','ready')`, internal).Scan(&count); err != nil {
			return GroupJoin{}, err
		}
		if count >= maximumGroupCallParticipants {
			return GroupJoin{}, ErrFull
		}
		ct, execErr := tx.Exec(ctx, `INSERT INTO active_call_users(user_id,group_call_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, userID, internal)
		if execErr != nil {
			return GroupJoin{}, execErr
		}
		if ct.RowsAffected() != 1 {
			return GroupJoin{}, ErrBusy
		}
		err = tx.QueryRow(ctx, `INSERT INTO group_call_sessions(call_id,user_id,device_id) VALUES($1,$2,$3) RETURNING external_id::text`, internal, userID, device).Scan(&sessionID)
		if err == nil {
			_, err = tx.Exec(ctx, `UPDATE group_calls SET version=version+1,empty_since=NULL WHERE id=$1`, internal)
		}
	}
	if err != nil {
		return GroupJoin{}, err
	}
	internal, value, err = scanGroupCall(tx.QueryRow(ctx, groupCallSelect+` WHERE gc.id=$1`, internal))
	if err != nil {
		return GroupJoin{}, err
	}
	value.Participants, err = loadParticipants(ctx, tx, internal)
	if err != nil {
		return GroupJoin{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return GroupJoin{}, err
	}
	return GroupJoin{GroupCall: value, SelfSessionID: sessionID}, nil
}

func (r *Repository) ReadyGroupCall(ctx context.Context, actor, id, session, device string) (GroupJoin, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return GroupJoin{}, err
	}
	defer tx.Rollback(ctx)
	var internal int64
	var status string
	err = tx.QueryRow(ctx, `SELECT gc.id,gc.status FROM group_calls gc WHERE gc.external_id=$1 FOR UPDATE OF gc`, id).Scan(&internal, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return GroupJoin{}, ErrNotFound
	}
	if err != nil {
		return GroupJoin{}, err
	}
	if status != "open" {
		return GroupJoin{}, ErrConflict
	}
	var sessionStatus string
	err = tx.QueryRow(ctx, `SELECT s.status FROM group_call_sessions s JOIN users u ON u.id=s.user_id WHERE s.external_id=$1 AND s.call_id=$2 AND u.external_id=$3 AND s.device_id=$4 AND s.status IN ('joining','ready') AND EXISTS(SELECT FROM participants p JOIN group_calls gc ON gc.thread_id=p.thread_id WHERE gc.id=s.call_id AND p.user_id=u.id AND p.left_seq IS NULL)`, session, internal, actor, device).Scan(&sessionStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return GroupJoin{}, ErrForbidden
	}
	if err != nil {
		return GroupJoin{}, err
	}
	if sessionStatus == "joining" {
		_, err = tx.Exec(ctx, `UPDATE group_call_sessions SET status='ready',last_seen_at=NOW() WHERE external_id=$1`, session)
		if err == nil {
			_, err = tx.Exec(ctx, `UPDATE group_calls SET version=version+1 WHERE id=$1`, internal)
		}
		if err == nil {
			payload, _ := json.Marshal(map[string]string{"session_id": session})
			_, err = tx.Exec(ctx, `INSERT INTO group_call_events(call_id,event_type,payload) VALUES($1,'group-call.participant-ready',$2)`, internal, payload)
		}
	} else {
		_, err = tx.Exec(ctx, `UPDATE group_call_sessions SET last_seen_at=NOW() WHERE external_id=$1`, session)
	}
	if err != nil {
		return GroupJoin{}, err
	}
	internal, value, err := scanGroupCall(tx.QueryRow(ctx, groupCallSelect+` WHERE gc.id=$1`, internal))
	if err != nil {
		return GroupJoin{}, err
	}
	value.Participants, err = loadParticipants(ctx, tx, internal)
	if err != nil {
		return GroupJoin{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return GroupJoin{}, err
	}
	return GroupJoin{GroupCall: value, SelfSessionID: session}, nil
}

func (r *Repository) LeaveGroupCall(ctx context.Context, actor, id, session, device string) (GroupCall, error) {
	return r.groupExit(ctx, actor, id, session, device, false)
}
func (r *Repository) EndGroupCall(ctx context.Context, actor, id string) (GroupCall, error) {
	return r.groupExit(ctx, actor, id, "", "", true)
}
func (r *Repository) groupExit(ctx context.Context, actor, id, session, device string, end bool) (GroupCall, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return GroupCall{}, err
	}
	defer tx.Rollback(ctx)

	// Match the lock order used by group creation before recording the end in chat history.
	var threadID int64
	err = tx.QueryRow(ctx, `SELECT t.id FROM threads t JOIN group_calls gc ON gc.thread_id=t.id
		WHERE gc.external_id=$1 FOR UPDATE OF t`, id).Scan(&threadID)
	if errors.Is(err, pgx.ErrNoRows) {
		return GroupCall{}, ErrNotFound
	}
	if err != nil {
		return GroupCall{}, err
	}
	internal, value, err := scanGroupCall(tx.QueryRow(ctx, groupCallSelect+` WHERE gc.external_id=$1 FOR UPDATE OF gc`, id))
	if err != nil {
		return GroupCall{}, err
	}
	if value.Status == "ended" {
		value.Participants = []GroupParticipant{}
		return value, tx.Commit(ctx)
	}

	if end {
		if actor != value.CreatedBy {
			return GroupCall{}, ErrForbidden
		}
	} else {
		var userID int64
		err = tx.QueryRow(ctx, `UPDATE group_call_sessions s SET status='left',left_at=NOW()
			FROM users u WHERE s.user_id=u.id AND s.external_id=$1 AND s.call_id=$2 AND u.external_id=$3
			AND s.device_id=$4 AND s.status IN ('joining','ready') RETURNING s.user_id`, session, internal, actor, device).Scan(&userID)
		if errors.Is(err, pgx.ErrNoRows) {
			return GroupCall{}, ErrForbidden
		}
		if err != nil {
			return GroupCall{}, err
		}
		if _, err = tx.Exec(ctx, `DELETE FROM active_call_users WHERE user_id=$1 AND group_call_id=$2`, userID, internal); err != nil {
			return GroupCall{}, err
		}
		if err = tx.QueryRow(ctx, `SELECT NOT EXISTS(SELECT FROM group_call_sessions
			WHERE call_id=$1 AND status IN ('joining','ready'))`, internal).Scan(&end); err != nil {
			return GroupCall{}, err
		}
	}
	if end {
		if err = finishGroupCall(ctx, tx, internal, threadID); err != nil {
			return GroupCall{}, err
		}
	} else {
		if _, err = tx.Exec(ctx, `UPDATE group_calls SET version=version+1 WHERE id=$1`, internal); err != nil {
			return GroupCall{}, err
		}
		if _, err = tx.Exec(ctx, `INSERT INTO group_call_events(call_id,event_type,payload)
			VALUES($1,'group-call.participant-left',jsonb_build_object('session_id',$2::text))`, internal, session); err != nil {
			return GroupCall{}, err
		}
	}
	_, value, err = scanGroupCall(tx.QueryRow(ctx, groupCallSelect+` WHERE gc.id=$1`, internal))
	if err != nil {
		return GroupCall{}, err
	}
	value.Participants, err = loadParticipants(ctx, tx, internal)
	if err != nil {
		return GroupCall{}, err
	}
	return value, tx.Commit(ctx)
}

func finishGroupCall(ctx context.Context, tx pgx.Tx, callID, threadID int64) error {
	if _, err := tx.Exec(ctx, `UPDATE group_call_sessions SET status='left',left_at=NOW()
		WHERE call_id=$1 AND status IN ('joining','ready')`, callID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM active_call_users WHERE group_call_id=$1`, callID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE group_calls SET status='ended',ended_at=NOW(),version=version+1 WHERE id=$1`, callID); err != nil {
		return err
	}
	var seq int64
	if err := tx.QueryRow(ctx, `UPDATE threads SET last_seq=last_seq+1 WHERE id=$1 RETURNING last_seq`, threadID).Scan(&seq); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO messages(thread_id,sender_id,seq,kind,content_format,content,metadata)
		SELECT thread_id,created_by,$2,'system','plaintext','Cuộc gọi nhóm đã kết thúc',
		jsonb_build_object('group_call_id',external_id::text,'call_media_type',media_type,'call_end_reason','completed')
		FROM group_calls WHERE id=$1`, callID, seq); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO group_call_events(call_id,event_type) VALUES($1,'group-call.ended')`, callID)
	return err
}

func (r *Repository) ValidateGroupSignal(ctx context.Context, actor, id, source, target, device string) (GroupCall, string, error) {
	value, err := r.GetGroupCall(ctx, actor, id)
	if err != nil {
		return GroupCall{}, "", err
	}
	if value.Status != "open" {
		return GroupCall{}, "", ErrConflict
	}
	var targetUser string
	err = r.pool.QueryRow(ctx, `SELECT target.external_id::text FROM group_calls gc JOIN group_call_sessions source ON source.call_id=gc.id JOIN users me ON me.id=source.user_id JOIN group_call_sessions destination ON destination.call_id=gc.id JOIN users target ON target.id=destination.user_id WHERE gc.external_id=$1 AND gc.status='open' AND source.external_id=$2 AND source.status='ready' AND me.external_id=$3 AND source.device_id=$4 AND destination.external_id=$5 AND destination.status='ready'`, id, source, actor, device, target).Scan(&targetUser)
	if errors.Is(err, pgx.ErrNoRows) {
		return GroupCall{}, "", ErrForbidden
	}
	return value, targetUser, err
}

func (r *Repository) PendingGroups(ctx context.Context) ([]GroupEvent, error) {
	rows, err := r.pool.Query(ctx, `SELECT e.id::text,e.event_type,gc.id,gc.external_id::text,t.external_id::text,creator.external_id::text,creator.username,gc.media_type,gc.status,gc.version,gc.created_at,gc.ended_at,e.payload,CASE WHEN e.payload ? 'recipients' THEN ARRAY(SELECT jsonb_array_elements_text(e.payload->'recipients'))
 ELSE ARRAY(SELECT u.external_id::text FROM participants p JOIN users u ON u.id=p.user_id WHERE p.thread_id=gc.thread_id AND p.left_seq IS NULL) END FROM group_call_events e JOIN group_calls gc ON gc.id=e.call_id JOIN threads t ON t.id=gc.thread_id JOIN users creator ON creator.id=gc.created_by WHERE e.published_at IS NULL ORDER BY e.created_at LIMIT 100`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []GroupEvent{}
	for rows.Next() {
		var item GroupEvent
		var internal int64
		var raw []byte
		if err = rows.Scan(&item.ID, &item.Type, &internal, &item.Call.ID, &item.Call.ThreadID, &item.Call.CreatedBy, &item.Call.CreatorName, &item.Call.MediaType, &item.Call.Status, &item.Call.Version, &item.Call.CreatedAt, &item.Call.EndedAt, &raw, &item.Recipients); err != nil {
			return nil, err
		}
		item.Call.Participants, err = loadParticipants(ctx, r.pool, internal)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}
func (r *Repository) PublishedGroup(ctx context.Context, id string) error {
	_, err := r.pool.Exec(ctx, `UPDATE group_call_events SET published_at=NOW() WHERE id=$1`, id)
	return err
}

func (r *Repository) ExpireGroups(ctx context.Context) error {
	// Lock rooms before inspecting or changing their sessions, just like join and ready.
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT gc.id FROM group_calls gc WHERE gc.status='open'
		AND (EXISTS (SELECT FROM group_call_sessions s WHERE s.call_id=gc.id AND
			((s.status='joining' AND s.last_seen_at<NOW()-INTERVAL '45 seconds') OR
			 (s.status='ready' AND s.last_seen_at<NOW()-INTERVAL '3 minutes')))
			OR (gc.created_at<NOW()-INTERVAL '45 seconds' AND NOT EXISTS (
				SELECT FROM group_call_sessions s WHERE s.call_id=gc.id AND s.status IN ('joining','ready'))))
		ORDER BY gc.id LIMIT 100 FOR UPDATE OF gc SKIP LOCKED`)
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil || len(ids) == 0 {
			return err
		}
		_, err = tx.Exec(ctx, `WITH locked AS (
		SELECT id,created_at FROM group_calls WHERE id=ANY($1) AND status='open'
	), stale AS (
		UPDATE group_call_sessions s SET status='left',left_at=NOW() FROM locked l WHERE s.call_id=l.id AND
			((s.status='joining' AND s.last_seen_at<NOW()-INTERVAL '45 seconds') OR
			 (s.status='ready' AND s.last_seen_at<NOW()-INTERVAL '3 minutes'))
		RETURNING s.id,s.call_id,s.user_id
	), freed AS (
		DELETE FROM active_call_users a USING stale s WHERE a.user_id=s.user_id AND a.group_call_id=s.call_id
	), room_state AS (
		SELECT l.id,NOT EXISTS(SELECT FROM group_call_sessions s WHERE s.call_id=l.id
			AND s.status IN ('joining','ready') AND NOT EXISTS(SELECT FROM stale WHERE stale.id=s.id)) AS empty
		FROM locked l WHERE l.created_at<NOW()-INTERVAL '45 seconds' OR EXISTS(SELECT FROM stale WHERE call_id=l.id)
	), updated AS (
		UPDATE group_calls gc SET version=version+1,
			status=CASE WHEN r.empty THEN 'ended' ELSE gc.status END,
			ended_at=CASE WHEN r.empty THEN NOW() ELSE gc.ended_at END
		FROM room_state r WHERE gc.id=r.id
		RETURNING gc.id,gc.status
	)
	INSERT INTO group_call_events(call_id,event_type)
	SELECT id,CASE WHEN status='ended' THEN 'group-call.ended' ELSE 'group-call.participant-left' END FROM updated`, ids)
		return err
	})
}
