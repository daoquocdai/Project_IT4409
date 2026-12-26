-- +goose Up
-- No email, username, OTP or token is stored in this retry queue.
CREATE TABLE deleted_account_cleanup (
    user_id uuid PRIMARY KEY,
    retry_until timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
    next_attempt timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deleted_account_cleanup_due ON deleted_account_cleanup(next_attempt);

-- +goose Down
DROP TABLE deleted_account_cleanup;
