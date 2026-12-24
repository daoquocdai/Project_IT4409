-- +goose Up
ALTER TABLE muted_threads ADD COLUMN muted_until timestamptz;

CREATE TABLE thread_clearances (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    thread_id bigint NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    through_seq bigint NOT NULL CHECK (through_seq >= 0),
    PRIMARY KEY (user_id, thread_id)
);

-- +goose Down
DROP TABLE thread_clearances;
ALTER TABLE muted_threads DROP COLUMN muted_until;
