-- +goose Up
CREATE TABLE saved_messages (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    saved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, message_id)
);
ALTER TABLE thread_preferences ADD COLUMN color text NOT NULL DEFAULT 'blue'
    CHECK (color IN ('blue', 'violet', 'teal', 'rose', 'slate'));

-- +goose Down
ALTER TABLE thread_preferences DROP COLUMN color;
DROP TABLE saved_messages;
