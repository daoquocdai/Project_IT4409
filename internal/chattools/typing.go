package chattools

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

const typingLifetime = 6 * time.Second
const typingInterval = 2 * time.Second

// Typing publishes a short-lived notification without receiving the draft itself.
func (h Handler) Typing(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), time.Second)
	defer cancel()

	key := h.TypingStream + ":typing:" + actor
	// Keep a global cap for rapid switching and throttle each conversation separately.
	global, err := h.TypingRedis.SetNX(ctx, key, "1", 150*time.Millisecond).Result()
	if err != nil || !global {
		c.Status(http.StatusNoContent)
		return
	}
	allowed, err := h.TypingRedis.SetNX(ctx, key+":"+thread.String(), "1", typingInterval).Result()
	if err != nil || !allowed {
		c.Status(http.StatusNoContent)
		return
	}
	rows, err := h.Pool.Query(ctx, `SELECT peer.external_id::text
 FROM participants mine JOIN users me ON me.id=mine.user_id JOIN threads t ON t.id=mine.thread_id
 JOIN participants member ON member.thread_id=t.id AND member.left_seq IS NULL AND member.user_id<>me.id
 JOIN users peer ON peer.id=member.user_id AND peer.delete_after IS NULL
 LEFT JOIN contacts contact ON contact.low_id=LEAST(me.id,peer.id) AND contact.high_id=GREATEST(me.id,peer.id)
 WHERE t.external_id=$1 AND me.external_id=$2 AND me.delete_after IS NULL AND mine.left_seq IS NULL
 AND NOT COALESCE(contact.low_blocked OR contact.high_blocked,false)
 AND (t.kind='group' OR contact.accepted OR contact.friends)`, thread, actor)
	if err != nil {
		c.Status(http.StatusNoContent)
		return
	}
	recipients, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(recipients) == 0 {
		c.Status(http.StatusNoContent)
		return
	}
	ids, err := json.Marshal(recipients)
	if err == nil {
		_ = h.TypingRedis.XAdd(ctx, &redis.XAddArgs{Stream: h.TypingStream, Values: map[string]any{
			"event": "thread.typing", "thread_id": thread.String(), "sender_id": actor,
			"recipient_ids": string(ids), "expires_at": time.Now().Add(typingLifetime).UnixMilli(),
		}}).Err()
	}
	c.Status(http.StatusNoContent)
}
