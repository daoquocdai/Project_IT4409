-- +goose Up
DROP INDEX users_email_unique;
CREATE INDEX users_email_lookup ON users (lower(email)) WHERE email IS NOT NULL;

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE email IS NOT NULL GROUP BY lower(email) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'cannot restore unique email index while shared emails exist';
  END IF;
END $$;
-- +goose StatementEnd
DROP INDEX users_email_lookup;
CREATE UNIQUE INDEX users_email_unique ON users (lower(email)) WHERE email IS NOT NULL;
