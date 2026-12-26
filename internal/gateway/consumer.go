package gateway

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"

	messageevent "github.com/daoquocdai/chat-api/internal/module/message/event"
	threadevent "github.com/daoquocdai/chat-api/internal/module/thread/event"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

const DefaultGroup = "ws-gateway"
const DefaultConsumer = "gateway-1" // Stable across restarts; only one gateway instance is supported.

type Consumer struct {
	client   redis.Cmdable
	hub      *Hub
	stream   string
	group    string
	name     string
	logger   *log.Logger
	readWait time.Duration
}

func NewConsumer(client redis.Cmdable, hub *Hub, stream, group, name string, logger *log.Logger) *Consumer {
	return &Consumer{client: client, hub: hub, stream: stream, group: group, name: name, logger: logger, readWait: time.Second}
}

func (c *Consumer) Run(ctx context.Context) {
	for ctx.Err() == nil {
		if err := c.consume(ctx); err != nil && ctx.Err() == nil {
			c.logger.Printf("Redis stream consumer error: %v", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
			}
		}
	}
}

func (c *Consumer) consume(ctx context.Context) error {
	if err := c.client.XGroupCreateMkStream(ctx, c.stream, c.group, "0").Err(); err != nil && !strings.Contains(err.Error(), "BUSYGROUP") {
		return fmt.Errorf("create group: %w", err)
	}
	// XREADGROUP with ID 0 replays this stable consumer's own pending entries.
	// The one-instance constraint means there are no other consumer PELs to claim.
	if err := c.recoverPending(ctx); err != nil {
		return err
	}
	for ctx.Err() == nil {
		streams, err := c.client.XReadGroup(ctx, &redis.XReadGroupArgs{
			Group: c.group, Consumer: c.name, Streams: []string{c.stream, ">"},
			Count: 100, Block: c.readWait,
		}).Result()
		if errors.Is(err, redis.Nil) {
			continue
		}
		if err != nil {
			return fmt.Errorf("read new entries: %w", err)
		}
		if err := c.handleStreams(ctx, streams); err != nil {
			return err
		}
	}
	return ctx.Err()
}

func (c *Consumer) recoverPending(ctx context.Context) error {
	for ctx.Err() == nil {
		streams, err := c.client.XReadGroup(ctx, &redis.XReadGroupArgs{
			Group: c.group, Consumer: c.name, Streams: []string{c.stream, "0"}, Count: 100, Block: -1,
		}).Result()
		if errors.Is(err, redis.Nil) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("recover pending entries: %w", err)
		}
		if len(streams) == 0 || len(streams[0].Messages) == 0 {
			return nil
		}
		if err := c.handleStreams(ctx, streams); err != nil {
			return err
		}
	}
	return ctx.Err()
}

func (c *Consumer) handleStreams(ctx context.Context, streams []redis.XStream) error {
	for _, stream := range streams {
		for _, entry := range stream.Messages {
			if err := ctx.Err(); err != nil {
				return err // Leave unprocessed entries pending for the next start.
			}
			event, err := decode(entry.Values)
			if err != nil {
				// A poison entry cannot be delivered; avoid a permanent pending loop.
				c.logger.Printf("discard invalid stream entry id=%s: %v", entry.ID, err)
			} else {
				if event.threadUpdated != nil {
					err = c.hub.DispatchThreadUpdated(*event.threadUpdated)
				} else if event.messageRecalled != nil {
					err = c.hub.DispatchRecall(*event.messageRecalled)
				} else if event.raw != nil {
					err = c.hub.DispatchRaw(event.raw, event.recipients)
				} else {
					err = c.hub.Dispatch(event.messageCreated)
				}
				if err != nil {
					return fmt.Errorf("queue entry id=%s: %w", entry.ID, err)
				}
			}
			if err := c.client.XAck(ctx, c.stream, c.group, entry.ID).Err(); err != nil {
				return fmt.Errorf("ack entry id=%s: %w", entry.ID, err)
			}
			// This stream has one consumer group. Never remove undelivered entries.
			if err := c.client.XDel(ctx, c.stream, entry.ID).Err(); err != nil {
				c.logger.Printf("delete acknowledged stream entry %s: %v", entry.ID, err)
			}
		}
	}
	return nil
}

type decodedEvent struct {
	messageCreated  messageevent.MessageCreated
	messageRecalled *messageevent.MessageRecalled
	threadUpdated   *threadevent.ThreadUpdated
	raw             map[string]any
	recipients      []string
}

func decode(values map[string]interface{}) (decodedEvent, error) {
	typeName, ok := values["event"].(string)
	if !ok || typeName == "" {
		return decodedEvent{}, fmt.Errorf("missing event")
	}
	switch typeName {
	case "contacts.changed":
		recipients, err := notificationRecipients(values)
		if err != nil {
			return decodedEvent{}, err
		}
		return decodedEvent{raw: map[string]any{"type": typeName}, recipients: recipients}, nil
	case "thread.interactions":
		event, err := decodeThreadUpdated(values)
		if err != nil {
			return decodedEvent{}, err
		}
		return decodedEvent{raw: map[string]any{"type": typeName, "thread_id": event.ThreadID}, recipients: event.RecipientIDs}, nil
	case threadevent.ThreadUpdatedType:
		event, err := decodeThreadUpdated(values)
		if err != nil {
			return decodedEvent{}, err
		}
		return decodedEvent{threadUpdated: &event}, nil
	case messageevent.MessageCreatedType:
		event, err := decodeMessageCreated(values)
		return decodedEvent{messageCreated: event}, err
	case messageevent.MessageRecalledType:
		event, err := decodeMessageRecalled(values)
		return decodedEvent{messageRecalled: &event}, err
	case "call.invited", "call.accepted", "call.ended", "call.offer", "call.answer", "call.ice":
		return decodeCallEvent(typeName, values)
	case "group-call.started", "group-call.participant-ready", "group-call.participant-left", "group-call.ended",
		"group-call.offer", "group-call.answer", "group-call.ice", "group-call.reconnect":
		return decodeCallEvent(typeName, values)
	case "thread.typing":
		return decodeTypingEvent(values)
	default:
		return decodedEvent{}, fmt.Errorf("unsupported event type")
	}
}

func decodeTypingEvent(values map[string]interface{}) (decodedEvent, error) {
	threadID, _ := values["thread_id"].(string)
	sender, _ := values["sender_id"].(string)
	expiresText, _ := values["expires_at"].(string)
	ids, _ := values["recipient_ids"].(string)
	var recipients []string
	expires, err := strconv.ParseInt(expiresText, 10, 64)
	if err != nil || !validPublicUUID(threadID) || !validPublicUUID(sender) ||
		json.Unmarshal([]byte(ids), &recipients) != nil || len(recipients) == 0 {
		return decodedEvent{}, fmt.Errorf("invalid typing event")
	}
	for _, id := range recipients {
		if !validPublicUUID(id) || id == sender {
			return decodedEvent{}, fmt.Errorf("invalid typing recipient")
		}
	}
	if expires <= time.Now().UnixMilli() {
		return decodedEvent{raw: map[string]any{}, recipients: nil}, nil
	}
	return decodedEvent{
		raw:        map[string]any{"type": "thread.typing", "thread_id": threadID, "sender_id": sender, "expires_at": expires},
		recipients: recipients,
	}, nil
}

func decodeCallEvent(eventType string, values map[string]interface{}) (decodedEvent, error) {
	recipientsText, ok := values["recipient_ids"].(string)
	var recipients []string
	if !ok || json.Unmarshal([]byte(recipientsText), &recipients) != nil || len(recipients) == 0 {
		return decodedEvent{}, fmt.Errorf("invalid call recipients")
	}
	for _, id := range recipients {
		if !validPublicUUID(id) {
			return decodedEvent{}, fmt.Errorf("invalid call recipient")
		}
	}
	callID, ok := values["call_id"].(string)
	if !ok || !validPublicUUID(callID) {
		return decodedEvent{}, fmt.Errorf("invalid call_id")
	}
	payload := map[string]any{"type": eventType, "call_id": callID}
	for _, key := range []string{"event_id", "thread_id", "caller_id", "callee_id", "caller_name", "media_type", "status", "end_reason", "ring_expires_at", "sender_id", "from_session_id", "target_session_id"} {
		if value, exists := values[key].(string); exists {
			payload[key] = value
		}
	}
	if raw, exists := values["payload"].(string); exists {
		var value any
		if json.Unmarshal([]byte(raw), &value) != nil {
			return decodedEvent{}, fmt.Errorf("invalid call payload")
		}
		payload["payload"] = value
	}
	return decodedEvent{raw: payload, recipients: recipients}, nil
}

func decodeMessageRecalled(values map[string]interface{}) (messageevent.MessageRecalled, error) {
	get := func(key string) (string, error) {
		value, ok := values[key].(string)
		if !ok || value == "" {
			return "", fmt.Errorf("missing %s", key)
		}
		return value, nil
	}
	var event messageevent.MessageRecalled
	var err error
	if event.EventID, err = get("event_id"); err != nil || !validPublicUUID(event.EventID) {
		return event, fmt.Errorf("invalid event_id")
	}
	if event.MessageID, err = get("message_id"); err != nil || !validPublicUUID(event.MessageID) {
		return event, fmt.Errorf("invalid message_id")
	}
	if event.ThreadID, err = get("thread_id"); err != nil || !validPublicUUID(event.ThreadID) {
		return event, fmt.Errorf("invalid thread_id")
	}
	if event.SenderID, err = get("sender_id"); err != nil || !validPublicUUID(event.SenderID) {
		return event, fmt.Errorf("invalid sender_id")
	}
	changeText, err := get("change_seq")
	if err != nil {
		return event, err
	}
	event.ChangeSeq, err = strconv.ParseInt(changeText, 10, 64)
	if err != nil || event.ChangeSeq <= 0 {
		return event, fmt.Errorf("invalid change_seq")
	}
	recalledText, err := get("recalled_at")
	if err != nil {
		return event, err
	}
	event.RecalledAt, err = time.Parse(time.RFC3339Nano, recalledText)
	if err != nil {
		return event, fmt.Errorf("invalid recalled_at")
	}
	recipientsText, ok := values["recipient_ids"].(string)
	if !ok || json.Unmarshal([]byte(recipientsText), &event.RecipientIDs) != nil || len(event.RecipientIDs) == 0 {
		return event, fmt.Errorf("invalid recipient_ids")
	}
	seen := map[string]bool{}
	unique := event.RecipientIDs[:0]
	for _, id := range event.RecipientIDs {
		if !validPublicUUID(id) {
			return event, fmt.Errorf("invalid recipient UUID")
		}
		if !seen[id] {
			unique = append(unique, id)
			seen[id] = true
		}
	}
	event.RecipientIDs = unique
	return event, nil
}

func decodeThreadUpdated(values map[string]interface{}) (threadevent.ThreadUpdated, error) {
	threadID, ok := values["thread_id"].(string)
	if !ok || !validPublicUUID(threadID) {
		return threadevent.ThreadUpdated{}, fmt.Errorf("invalid thread_id")
	}
	recipients, err := notificationRecipients(values)
	if err != nil {
		return threadevent.ThreadUpdated{}, err
	}
	return threadevent.ThreadUpdated{ThreadID: threadID, RecipientIDs: recipients}, nil
}

func notificationRecipients(values map[string]interface{}) ([]string, error) {
	text, ok := values["recipient_ids"].(string)
	var recipients []string
	if !ok || json.Unmarshal([]byte(text), &recipients) != nil || len(recipients) == 0 {
		return nil, fmt.Errorf("invalid recipient_ids")
	}
	unique := make([]string, 0, len(recipients))
	seen := make(map[string]bool, len(recipients))
	for _, recipientID := range recipients {
		if !validPublicUUID(recipientID) {
			return nil, fmt.Errorf("invalid recipient UUID")
		}
		if !seen[recipientID] {
			unique = append(unique, recipientID)
			seen[recipientID] = true
		}
	}
	return unique, nil
}

func validPublicUUID(value string) bool {
	id, err := uuid.Parse(value)
	return err == nil && id != uuid.Nil && id.String() == value
}

func decodeMessageCreated(values map[string]interface{}) (messageevent.MessageCreated, error) {
	get := func(key string) (string, error) {
		value, ok := values[key].(string)
		if !ok || value == "" {
			return "", fmt.Errorf("missing %s", key)
		}
		return value, nil
	}
	typeName, err := get("event")
	if err != nil {
		return messageevent.MessageCreated{}, err
	}
	if typeName != messageevent.MessageCreatedType {
		return messageevent.MessageCreated{}, fmt.Errorf("unsupported event type")
	}
	var event messageevent.MessageCreated
	for _, field := range []struct {
		key  string
		dest *string
	}{
		{"message_id", &event.MessageID}, {"thread_id", &event.ThreadID},
		{"sender_id", &event.SenderID},
		{"kind", &event.Kind}, {"content_format", &event.ContentFormat}, {"content", &event.Content},
	} {
		// Empty content is allowed; all other fields are required.
		if field.key == "content" {
			value, ok := values[field.key].(string)
			if !ok {
				return messageevent.MessageCreated{}, fmt.Errorf("missing content")
			}
			*field.dest = value
		} else {
			*field.dest, err = get(field.key)
			if err != nil {
				return messageevent.MessageCreated{}, err
			}
		}
	}
	if text, ok := values["recipient_ids"].(string); ok {
		if err := json.Unmarshal([]byte(text), &event.RecipientIDs); err != nil || event.RecipientIDs == nil {
			return messageevent.MessageCreated{}, fmt.Errorf("invalid recipient_ids")
		}
	} else {
		// Read existing entries already stored before the recipient-list contract.
		recipient, err := get("recipient_id")
		if err != nil {
			return messageevent.MessageCreated{}, err
		}
		event.RecipientIDs = []string{recipient}
	}
	event.ThreadKind, _ = values["thread_kind"].(string)
	if event.ThreadKind == "" {
		event.ThreadKind = "direct"
	}
	if _, present := values["revision"]; present {
		text, _ := values["revision"].(string)
		revision, err := strconv.ParseInt(text, 10, 32)
		if err != nil || revision < 0 {
			return messageevent.MessageCreated{}, fmt.Errorf("invalid revision")
		}
		event.Revision = int32(revision)
	}
	seqText, err := get("seq")
	if err != nil {
		return messageevent.MessageCreated{}, err
	}
	event.Seq, err = strconv.ParseInt(seqText, 10, 64)
	if err != nil || event.Seq <= 0 {
		return messageevent.MessageCreated{}, fmt.Errorf("invalid seq")
	}
	createdText, err := get("created_at")
	if err != nil {
		return messageevent.MessageCreated{}, err
	}
	event.CreatedAt, err = time.Parse(time.RFC3339Nano, createdText)
	if err != nil {
		return messageevent.MessageCreated{}, fmt.Errorf("invalid created_at")
	}
	if reply, ok := values["reply_to"].(string); ok && reply != "" {
		if _, err := uuid.Parse(reply); err != nil {
			return event, fmt.Errorf("invalid reply_to")
		}
		event.ReplyTo = reply
	}
	return event, nil
}
