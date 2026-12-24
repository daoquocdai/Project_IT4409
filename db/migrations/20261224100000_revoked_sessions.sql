-- +goose Up
-- Logins ended by the user before their token expired.
CREATE TABLE revoked_sessions (
    id uuid PRIMARY KEY,
    expires_at timestamptz NOT NULL
);
CREATE INDEX revoked_sessions_expiry_idx ON revoked_sessions(expires_at);

-- +goose Down
DROP TABLE revoked_sessions;
