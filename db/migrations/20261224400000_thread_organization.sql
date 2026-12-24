-- +goose Up
CREATE TABLE thread_preferences (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    thread_id bigint NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    pinned_at timestamptz,
    archived_at timestamptz,
    PRIMARY KEY (user_id, thread_id)
);

-- +goose Down
DROP TABLE thread_preferences;
