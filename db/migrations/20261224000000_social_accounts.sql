-- +goose Up
ALTER TABLE users ADD COLUMN delete_after timestamptz,
    ADD COLUMN erased boolean NOT NULL DEFAULT false,
    ADD COLUMN avatar bytea, ADD COLUMN avatar_version uuid;
CREATE INDEX users_pending_deletion ON users(delete_after) WHERE delete_after IS NOT NULL AND NOT erased;

-- Remember initialized demo names across deletion and application restarts.
CREATE TABLE seeded_demo_users (username text PRIMARY KEY);
CREATE TABLE contacts (
    low_id bigint NOT NULL REFERENCES users(id),
    high_id bigint NOT NULL REFERENCES users(id),
    CHECK (low_id < high_id),
    PRIMARY KEY (low_id, high_id),
    friend_sender bigint CHECK (friend_sender IN (low_id, high_id)),
    friends boolean NOT NULL DEFAULT false,
    low_blocked boolean NOT NULL DEFAULT false,
    high_blocked boolean NOT NULL DEFAULT false,
    message_sender bigint CHECK (message_sender IN (low_id, high_id)),
    sent integer NOT NULL DEFAULT 0 CHECK (sent BETWEEN 0 AND 5),
    accepted boolean NOT NULL DEFAULT false
);
-- Conversations with existing messages keep their previous permissions.
INSERT INTO contacts(low_id,high_id,accepted)
SELECT DISTINCT a.user_id,b.user_id,true FROM threads t
JOIN participants a ON a.thread_id=t.id
JOIN participants b ON b.thread_id=t.id AND a.user_id<b.user_id
WHERE t.kind='direct' AND t.last_seq>0;

-- +goose Down
DROP TABLE contacts;
DROP TABLE seeded_demo_users;
ALTER TABLE users DROP COLUMN avatar_version, DROP COLUMN avatar, DROP COLUMN erased, DROP COLUMN delete_after;
