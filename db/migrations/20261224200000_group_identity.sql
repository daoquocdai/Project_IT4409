-- +goose Up
ALTER TABLE threads ADD COLUMN avatar bytea, ADD COLUMN avatar_version uuid;
CREATE UNIQUE INDEX threads_avatar_version ON threads(avatar_version) WHERE avatar_version IS NOT NULL;
ALTER TABLE participants ADD COLUMN nickname text NOT NULL DEFAULT ''
    CHECK (char_length(nickname) <= 50);

-- +goose Down
ALTER TABLE participants DROP COLUMN nickname;
DROP INDEX threads_avatar_version;
ALTER TABLE threads DROP COLUMN avatar_version, DROP COLUMN avatar;
