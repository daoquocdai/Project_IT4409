package chattools

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/daoquocdai/chat-api/internal/e2ee"
	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/daoquocdai/chat-api/internal/social"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

func (h Handler) notify(ctx context.Context, event, thread string, recipients []string) {
	if h.TypingRedis == nil || len(recipients) == 0 {
		return
	}
	ids, _ := json.Marshal(recipients)
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	values := map[string]any{"event": event, "recipient_ids": string(ids)}
	if thread != "" {
		values["thread_id"] = thread
	}
	if err := h.TypingRedis.XAdd(ctx, &redis.XAddArgs{Stream: h.TypingStream, Values: values}).Err(); err != nil {
		log.Printf("notify %s: %v", event, err)
	}
}

func (h Handler) NotifyContacts(ctx context.Context, a, b string) {
	h.notify(ctx, "contacts.changed", "", []string{a, b})
}

// NotifyProfile refreshes the owner's sessions and people connected through a contact or conversation.
func (h Handler) NotifyProfile(ctx context.Context, actor string) {
	h.NotifyUsers(ctx, h.ProfileAudience(ctx, actor))
}

// NotifyUsers asks the given users' sessions to reload their directory.
func (h Handler) NotifyUsers(ctx context.Context, users []string) {
	h.notify(ctx, "contacts.changed", "", users)
}

// ProfileAudience lists the owner and everyone who can currently see the profile.
func (h Handler) ProfileAudience(ctx context.Context, actor string) []string {
	rows, err := h.Pool.Query(ctx, `WITH owner AS (SELECT id FROM users WHERE external_id=$1)
 SELECT DISTINCT u.external_id::text FROM users u CROSS JOIN owner o
 WHERE u.delete_after IS NULL AND (u.id=o.id OR EXISTS (
 SELECT 1 FROM contacts c WHERE c.low_id=LEAST(u.id,o.id) AND c.high_id=GREATEST(u.id,o.id)
 ) OR EXISTS (
 SELECT 1 FROM participants a JOIN participants b USING(thread_id)
 WHERE a.user_id=o.id AND b.user_id=u.id AND a.left_seq IS NULL AND b.left_seq IS NULL
 ))`, actor)
	if err != nil {
		log.Printf("notify profile lookup failed: %v", err)
		return nil
	}
	users, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		log.Printf("notify profile lookup failed: %v", err)
		return nil
	}
	return users
}

func (h Handler) interactionChanged(ctx context.Context, thread uuid.UUID) {
	rows, err := h.Pool.Query(ctx, `SELECT u.external_id::text FROM participants p
 JOIN threads t ON t.id=p.thread_id JOIN users u ON u.id=p.user_id
 WHERE t.external_id=$1 AND p.left_seq IS NULL`, thread)
	if err != nil {
		return
	}
	users, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err == nil {
		h.notify(ctx, "thread.interactions", thread.String(), users)
	}
}

func (h Handler) Interactions(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	from, err := strconv.ParseInt(c.DefaultQuery("from", "1"), 10, 64)
	if err != nil || from < 1 {
		c.Status(400)
		return
	}
	ctx := c.Request.Context()
	var delivered int64
	err = h.Pool.QueryRow(ctx, `SELECT COALESCE(peer.delivered_seq,0) FROM threads t
 JOIN participants p ON p.thread_id=t.id AND p.left_seq IS NULL JOIN users u ON u.id=p.user_id
 LEFT JOIN participants peer ON peer.thread_id=t.id AND peer.user_id<>p.user_id AND t.kind='direct' AND peer.left_seq IS NULL
 WHERE t.external_id=$1 AND u.external_id=$2`, thread, actor).Scan(&delivered)
	if errors.Is(err, pgx.ErrNoRows) {
		c.Status(404)
		return
	}
	if err != nil {
		respondError(c, err)
		return
	}
	rows, err := h.Pool.Query(ctx, `WITH accessible AS (SELECT mine.user_id,t.id AS thread_id`+actorMembership+`)
 SELECT m.external_id::text,m.revision,CASE WHEN m.revision>0 THEN m.content ELSE '' END,
 COALESCE((SELECT json_agg(json_build_object('emoji',r.emoji,'mine',r.user_id=mine.user_id)
 ORDER BY r.emoji,r.user_id) FROM message_reactions r WHERE r.message_id=m.id),'[]')
 FROM accessible mine JOIN messages m ON m.thread_id=mine.thread_id
 WHERE m.seq>=$3 AND m.recalled_at IS NULL AND (m.revision>0 OR EXISTS(SELECT FROM message_reactions WHERE message_id=m.id))
 AND `+historyVisible+` ORDER BY m.seq`, thread, actor, from)
	if err != nil {
		respondError(c, err)
		return
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (gin.H, error) {
		var id, content string
		var revision int32
		var reactions json.RawMessage
		err := row.Scan(&id, &revision, &content, &reactions)
		return gin.H{"id": id, "revision": revision, "content": content, "reactions": reactions}, err
	})
	if err != nil {
		respondError(c, err)
		return
	}
	c.JSON(200, gin.H{"delivered_seq": delivered, "items": items})
}

func (h Handler) Received(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	var b struct {
		Seq int64 `json:"seq"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	if c.ShouldBindJSON(&b) != nil || b.Seq < 1 {
		c.Status(400)
		return
	}
	ctx := c.Request.Context()
	res, err := h.Pool.Exec(ctx, `UPDATE participants p SET delivered_seq=$3
 FROM users u,threads t WHERE p.thread_id=t.id AND p.user_id=u.id AND p.left_seq IS NULL
 AND t.external_id=$1 AND u.external_id=$2 AND t.kind='direct' AND p.delivered_seq<$3
 AND EXISTS(SELECT FROM messages m WHERE m.thread_id=t.id AND m.seq=$3 AND m.sender_id<>p.user_id AND m.seq>=p.joined_seq)`, thread, actor, b.Seq)
	if err != nil {
		respondError(c, err)
		return
	}
	if res.RowsAffected() > 0 {
		h.interactionChanged(ctx, thread)
	}
	c.Status(204)
}

func (h Handler) React(c *gin.Context) { h.modify(c, false) }
func (h Handler) Edit(c *gin.Context)  { h.modify(c, true) }

var errStaleRevision = errors.New("stale revision")
var errBadContent = errors.New("invalid message body")

func (h Handler) modify(c *gin.Context, edit bool) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	message, err := uuid.Parse(c.Param("message"))
	var b struct {
		Emoji    string `json:"emoji"`
		Content  string `json:"content"`
		Revision int32  `json:"revision"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16384)
	if err != nil || c.ShouldBindJSON(&b) != nil {
		c.Status(400)
		return
	}
	if !edit {
		switch b.Emoji {
		case "", "👍", "❤️", "😂", "😮", "😢", "🔥":
		default:
			c.Status(400)
			return
		}
	}
	ctx := c.Request.Context()
	err = pgx.BeginFunc(ctx, h.Pool, func(tx pgx.Tx) error {
		var user, id, owner, threadID int64
		var revision int32
		var kind, epoch string
		var attached bool
		err := tx.QueryRow(ctx, `WITH accessible AS (SELECT mine.user_id,t.id AS thread_id,t.kind`+actorMembership+`)
 SELECT mine.user_id,m.id,m.sender_id,m.thread_id,mine.kind,m.revision,COALESCE(m.epoch_id::text,''),
 EXISTS(SELECT FROM attachments WHERE message_id=m.id)
 FROM accessible mine JOIN messages m ON m.thread_id=mine.thread_id
 WHERE m.external_id=$3 AND m.recalled_at IS NULL AND m.kind='text' AND `+historyVisible+`
 FOR UPDATE OF m`, thread, actor, message).Scan(&user, &id, &owner, &threadID, &kind, &revision, &epoch, &attached)
		if err != nil {
			return err
		}
		if edit && (user != owner || attached) {
			return pgx.ErrNoRows
		}
		if kind == "direct" {
			var peer int64
			var peerExternal string
			if err := tx.QueryRow(ctx, `SELECT u.id,u.external_id::text FROM users u JOIN participants p ON p.user_id=u.id
   WHERE p.thread_id=$1 AND p.left_seq IS NULL AND u.id<>$2`, threadID, user).Scan(&peer, &peerExternal); err != nil {
				return err
			}
			if err := social.CheckContact(ctx, tx, user, peer); err != nil {
				return err
			}
			if edit {
				envelope, err := e2ee.ParseMessageEnvelope(b.Content)
				if err != nil || envelope.EpochID != epoch || envelope.RecipientID != peerExternal {
					return errBadContent
				}
			}
		} else if edit {
			b.Content = strings.TrimSpace(b.Content)
			if b.Content == "" || utf8.RuneCountInString(b.Content) > 1000 || strings.ContainsRune(b.Content, 0) {
				return errBadContent
			}
		}
		if edit {
			if revision != b.Revision {
				return errStaleRevision
			}
			_, err = tx.Exec(ctx, `UPDATE messages SET revision=revision+1,content=$2 WHERE id=$1`, id, b.Content)
		} else if b.Emoji == "" {
			_, err = tx.Exec(ctx, `DELETE FROM message_reactions WHERE message_id=$1 AND user_id=$2`, id, user)
		} else {
			_, err = tx.Exec(ctx, `INSERT INTO message_reactions(message_id,user_id,emoji) VALUES($1,$2,$3)
  ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=excluded.emoji`, id, user, b.Emoji)
		}
		return err
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		c.JSON(404, gin.H{"error": "Tin nhắn không khả dụng."})
	case errors.Is(err, errBadContent):
		c.JSON(400, gin.H{"error": "Nội dung không hợp lệ."})
	case errors.Is(err, errStaleRevision):
		c.JSON(409, gin.H{"error": "Tin đã thay đổi trên thiết bị khác. Hãy mở lại để sửa."})
	case err != nil:
		respondError(c, err)
	default:
		h.interactionChanged(ctx, thread)
		c.Status(204)
	}
}

func (h Handler) CallHistory(c *gin.Context) {
	actor, _ := middleware.AuthenticatedUserID(c)
	rows, err := h.Pool.Query(c.Request.Context(), `WITH me AS (SELECT id FROM users WHERE external_id=$1)
 SELECT t.external_id::text,m.created_at,m.content,COALESCE(m.metadata->>'call_media_type','audio'),
 COALESCE(m.metadata->>'call_end_reason',''),COALESCE(c.caller_id=me.id,false)
 FROM me JOIN participants p ON p.user_id=me.id AND p.left_seq IS NULL
 JOIN threads t ON t.id=p.thread_id JOIN messages m ON m.thread_id=t.id AND m.seq>=p.joined_seq
 LEFT JOIN calls c ON c.external_id=(m.metadata->>'call_id')::uuid
 WHERE m.kind='system' AND (m.metadata ? 'call_id' OR m.metadata ? 'group_call_id')
 AND NOT EXISTS(SELECT FROM thread_clearances x WHERE x.user_id=me.id AND x.thread_id=t.id AND x.through_seq>=m.seq)
 ORDER BY m.created_at DESC,m.id DESC LIMIT 100`, actor)
	if err != nil {
		respondError(c, err)
		return
	}
	entries, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (gin.H, error) {
		var thread, content, media, reason string
		var at time.Time
		var outgoing bool
		err := row.Scan(&thread, &at, &content, &media, &reason, &outgoing)
		return gin.H{"thread_id": thread, "at": at, "content": content, "media": media, "reason": reason, "outgoing": outgoing}, err
	})
	if err != nil {
		respondError(c, err)
		return
	}
	c.JSON(200, entries)
}
