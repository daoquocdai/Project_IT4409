-- +goose Up
ALTER TABLE messages ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE participants ADD COLUMN delivered_seq BIGINT NOT NULL DEFAULT 0;
CREATE TABLE message_reactions (
    message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL CHECK (emoji IN ('👍','❤️','😂','😮','😢','🔥')),
    PRIMARY KEY (message_id, user_id)
);

-- +goose Down
DROP TABLE message_reactions;
ALTER TABLE participants DROP COLUMN delivered_seq;
ALTER TABLE messages DROP COLUMN revision;
