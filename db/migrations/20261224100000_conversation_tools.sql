-- +goose Up
ALTER TABLE messages ADD COLUMN reply_to UUID REFERENCES messages(external_id) ON DELETE SET NULL;

CREATE TABLE pinned_messages (
    message_id BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    pinned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE muted_threads (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    thread_id BIGINT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, thread_id)
);

-- +goose Down
DROP TABLE muted_threads;
DROP TABLE pinned_messages;
ALTER TABLE messages DROP COLUMN reply_to;
