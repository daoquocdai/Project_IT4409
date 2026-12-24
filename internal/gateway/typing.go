package gateway

import (
	"context"
	"log"

	"github.com/daoquocdai/chat-api/internal/typing"
	"github.com/redis/go-redis/v9"
)

// RunTyping forwards typing events until ctx ends. go-redis reconnects and
// subscribes again by itself; events missed meanwhile are out of date anyway.
func RunTyping(ctx context.Context, client *redis.Client, hub *Hub, channel string, logger *log.Logger) {
	subscription := client.Subscribe(ctx, channel)
	defer subscription.Close()
	messages := subscription.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case message, ok := <-messages:
			if !ok {
				return
			}
			if err := hub.dispatchTyping(message.Payload); err != nil {
				logger.Printf("discard typing event: %v", err)
			}
		}
	}
}

func (h *Hub) dispatchTyping(payload string) error {
	event, err := typing.Decode(payload)
	if err != nil {
		return err
	}
	return h.DispatchRaw(map[string]any{
		"type": typing.EventType, "thread_id": event.ThreadID, "sender_id": event.SenderID,
	}, event.RecipientIDs)
}
