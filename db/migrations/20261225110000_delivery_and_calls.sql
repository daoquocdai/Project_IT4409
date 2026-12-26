-- +goose Up
ALTER TABLE calls
    ADD COLUMN caller_seen_at TIMESTAMPTZ,
    ADD COLUMN callee_seen_at TIMESTAMPTZ;
CREATE INDEX calls_live_idx ON calls(status) WHERE status IN ('connecting','active');
UPDATE calls SET caller_seen_at=now(),callee_seen_at=now() WHERE status='active';

UPDATE messages SET content='Cuộc gọi nhóm đã kết thúc'
 WHERE kind='system' AND metadata ? 'group_call_id' AND content='Cu?c g?i nh?m ?? k?t th?c';

-- Only references are queued. Recall removes the content at its source.
CREATE TABLE message_delivery_queue (
    message_id BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    retry_at TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '5 seconds'
);
CREATE INDEX message_delivery_due ON message_delivery_queue(retry_at);

-- +goose Down
DROP TABLE message_delivery_queue;
DROP INDEX calls_live_idx;
ALTER TABLE calls DROP COLUMN caller_seen_at, DROP COLUMN callee_seen_at;
