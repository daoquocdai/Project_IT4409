-- +goose Up
ALTER TABLE users ADD COLUMN email TEXT, ADD COLUMN email_verified_at TIMESTAMPTZ;
CREATE UNIQUE INDEX users_email_unique ON users (lower(email)) WHERE email IS NOT NULL;

-- +goose Down
DROP INDEX users_email_unique;
ALTER TABLE users DROP COLUMN email_verified_at, DROP COLUMN email;
