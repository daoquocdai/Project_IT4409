-- name: CreateDirectThread :one
INSERT INTO threads (kind, created_by)
VALUES ('direct', sqlc.arg(created_by))
RETURNING id, external_id;

-- name: LockUsersForDirectThread :many
SELECT id, external_id, public_bundle
FROM users
WHERE id IN (sqlc.arg(user_low_id), sqlc.arg(user_high_id))
ORDER BY id
FOR UPDATE;

-- name: GetDirectThreadByParticipants :one
SELECT thread.external_id
FROM threads AS thread
JOIN participants AS participant
  ON participant.thread_id = thread.id
 AND participant.left_seq IS NULL
WHERE thread.kind = 'direct'
GROUP BY thread.id
HAVING COUNT(*) = 2
   AND MIN(participant.user_id) = sqlc.arg(user_low_id)
   AND MAX(participant.user_id) = sqlc.arg(user_high_id)
ORDER BY thread.id
LIMIT 1;

-- name: CreateParticipant :exec
INSERT INTO participants (thread_id, user_id, role, joined_seq, last_read_seq)
VALUES (sqlc.arg(thread_id), sqlc.arg(user_id), 'member', 1, 0);

-- name: GetThreadSummaryForUser :one
SELECT
    t.id, t.external_id, t.kind, COALESCE(t.name, '') AS name,
    t.avatar_version, COALESCE(clearance.through_seq, -1)::bigint AS cleared_through,
    mine.role,
    COALESCE(peer.external_id, '00000000-0000-0000-0000-000000000000'::UUID) AS peer_external_id,
    CASE WHEN peer.delete_after IS NOT NULL THEN 'Tài khoản đã xóa'
         WHEN CASE WHEN mine.user_id < peer.id THEN rel.high_blocked ELSE rel.low_blocked END THEN 'Người dùng không tồn tại'
         ELSE COALESCE(peer.username, '') END AS peer_username,
    t.last_seq, mine.joined_seq, mine.last_read_seq,
    COALESCE(other.last_read_seq, 0)::BIGINT AS peer_last_read_seq,
    (SELECT COUNT(*) FROM participants AS member
     WHERE member.thread_id = t.id AND member.left_seq IS NULL) AS member_count,
    (SELECT COUNT(*) FROM messages AS unread_message
     WHERE unread_message.thread_id = t.id
       AND unread_message.seq >= mine.joined_seq
       AND unread_message.seq > GREATEST(mine.last_read_seq, COALESCE(clearance.through_seq, -1))
       AND unread_message.sender_id <> mine.user_id) AS unread_count,
    last_message.seq AS last_message_seq,
    last_sender.external_id AS last_message_sender_external_id,
    COALESCE(last_message.content, '') AS last_message_content,
    last_message.recalled_at AS last_message_recalled_at,
    last_message.created_at AS last_message_created_at,
    t.created_at
FROM threads AS t
JOIN participants AS mine
  ON mine.thread_id = t.id
 AND mine.user_id = sqlc.arg(user_id)
 AND mine.left_seq IS NULL
LEFT JOIN thread_clearances AS clearance ON clearance.thread_id=t.id AND clearance.user_id=mine.user_id
LEFT JOIN participants AS other
  ON t.kind = 'direct'
 AND other.thread_id = t.id
 AND other.user_id <> mine.user_id
 AND other.left_seq IS NULL
LEFT JOIN users AS peer ON peer.id = other.user_id
LEFT JOIN contacts AS rel ON rel.low_id=LEAST(mine.user_id,peer.id) AND rel.high_id=GREATEST(mine.user_id,peer.id)
LEFT JOIN messages AS last_message
  ON last_message.thread_id = t.id AND last_message.seq = t.last_seq
 AND last_message.seq > COALESCE(clearance.through_seq, -1)
LEFT JOIN users AS last_sender ON last_sender.id = last_message.sender_id
WHERE t.external_id = sqlc.arg(thread_external_id);

-- name: ListThreadsForUser :many
SELECT
    t.id, t.external_id, t.kind, COALESCE(t.name, '') AS name,
    t.avatar_version, COALESCE(clearance.through_seq, -1)::bigint AS cleared_through,
    mine.role,
    COALESCE(peer.external_id, '00000000-0000-0000-0000-000000000000'::UUID) AS peer_external_id,
    CASE WHEN peer.delete_after IS NOT NULL THEN 'Tài khoản đã xóa'
         WHEN CASE WHEN mine.user_id < peer.id THEN rel.high_blocked ELSE rel.low_blocked END THEN 'Người dùng không tồn tại'
         ELSE COALESCE(peer.username, '') END AS peer_username,
    t.last_seq, mine.joined_seq, mine.last_read_seq,
    COALESCE(other.last_read_seq, 0)::BIGINT AS peer_last_read_seq,
    (SELECT COUNT(*) FROM participants AS member
     WHERE member.thread_id = t.id AND member.left_seq IS NULL) AS member_count,
    (SELECT COUNT(*) FROM messages AS unread_message
     WHERE unread_message.thread_id = t.id
       AND unread_message.seq >= mine.joined_seq
       AND unread_message.seq > GREATEST(mine.last_read_seq, COALESCE(clearance.through_seq, -1))
       AND unread_message.sender_id <> mine.user_id) AS unread_count,
    last_message.seq AS last_message_seq,
    last_sender.external_id AS last_message_sender_external_id,
    COALESCE(last_message.content, '') AS last_message_content,
    last_message.recalled_at AS last_message_recalled_at,
    last_message.created_at AS last_message_created_at,
    t.created_at
FROM threads AS t
JOIN participants AS mine
  ON mine.thread_id = t.id
 AND mine.user_id = sqlc.arg(user_id)
 AND mine.left_seq IS NULL
LEFT JOIN thread_clearances AS clearance ON clearance.thread_id=t.id AND clearance.user_id=mine.user_id
LEFT JOIN participants AS other
  ON t.kind = 'direct'
 AND other.thread_id = t.id
 AND other.user_id <> mine.user_id
 AND other.left_seq IS NULL
LEFT JOIN users AS peer ON peer.id = other.user_id
LEFT JOIN contacts AS rel ON rel.low_id=LEAST(mine.user_id,peer.id) AND rel.high_id=GREATEST(mine.user_id,peer.id)
LEFT JOIN messages AS last_message
  ON last_message.thread_id = t.id AND last_message.seq = t.last_seq
 AND last_message.seq > COALESCE(clearance.through_seq, -1)
LEFT JOIN users AS last_sender ON last_sender.id = last_message.sender_id
WHERE t.last_seq > COALESCE(clearance.through_seq, -1)
ORDER BY COALESCE(last_message.created_at, t.created_at) DESC, t.id DESC;

-- name: MarkThreadRead :one
UPDATE participants AS participant
SET last_read_seq = GREATEST(participant.last_read_seq, sqlc.arg(last_read_seq))
FROM threads AS thread
WHERE participant.thread_id = thread.id
  AND participant.user_id = sqlc.arg(user_id)
  AND participant.left_seq IS NULL
  AND thread.external_id = sqlc.arg(thread_external_id)
  AND sqlc.arg(last_read_seq) >= participant.joined_seq - 1
  AND sqlc.arg(last_read_seq) <= thread.last_seq
RETURNING participant.last_read_seq;
