// Package typing tells the other members of a conversation that someone is typing.
package typing

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

// EventType is the WebSocket event name.
const EventType = "typing"

// Event is worthless after a few seconds. It travels by Redis Pub/Sub, not by
// the stream: the stream stores every entry and replays it after a restart.
type Event struct {
	ThreadID     string   `json:"thread_id"`
	SenderID     string   `json:"sender_id"`
	RecipientIDs []string `json:"recipient_ids"`
}

// Decode validates an event received by the gateway.
func Decode(payload string) (Event, error) {
	var event Event
	if err := json.Unmarshal([]byte(payload), &event); err != nil {
		return Event{}, err
	}
	for _, id := range append([]string{event.ThreadID, event.SenderID}, event.RecipientIDs...) {
		if parsed, err := uuid.Parse(id); err != nil || parsed == uuid.Nil || parsed.String() != id {
			return Event{}, errors.New("invalid UUID in typing event")
		}
	}
	if len(event.RecipientIDs) == 0 {
		return Event{}, errors.New("typing event without recipients")
	}
	return event, nil
}

// Channel sits next to the project's stream, so two deployments sharing one
// Redis do not mix.
func Channel(stream string) string { return stream + ":typing" }

type Handler struct {
	Pool    *pgxpool.Pool
	Redis   redis.Cmdable
	Channel string
}

// Notify answers 204 even when there is nobody to tell: the event is only a hint
// and must not reveal who blocked whom.
func (h Handler) Notify(c *gin.Context) {
	actor, _ := middleware.AuthenticatedUserID(c)
	thread, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "thread ID must be a UUID"})
		return
	}
	event := Event{ThreadID: thread.String(), SenderID: actor}
	err = h.Pool.QueryRow(c.Request.Context(), `SELECT COALESCE(ARRAY_AGG(other.external_id::text),'{}')
 FROM threads t JOIN users me ON me.external_id=$1::uuid
 JOIN participants mine ON mine.thread_id=t.id AND mine.user_id=me.id AND mine.left_seq IS NULL
 JOIN participants p ON p.thread_id=t.id AND p.user_id<>me.id AND p.left_seq IS NULL
 JOIN users other ON other.id=p.user_id AND other.delete_after IS NULL
 WHERE t.external_id=$2::uuid AND NOT (t.kind='direct' AND EXISTS(SELECT FROM contacts
 WHERE low_id=LEAST(me.id,other.id) AND high_id=GREATEST(me.id,other.id) AND (low_blocked OR high_blocked)))`,
		actor, event.ThreadID).Scan(&event.RecipientIDs)
	if err == nil && len(event.RecipientIDs) > 0 {
		var payload []byte
		if payload, err = json.Marshal(event); err == nil {
			err = h.Redis.Publish(c.Request.Context(), h.Channel, payload).Err()
		}
	}
	if err != nil {
		log.Printf("typing: %v", err)
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "typing is temporarily unavailable"})
		return
	}
	c.Status(http.StatusNoContent)
}
