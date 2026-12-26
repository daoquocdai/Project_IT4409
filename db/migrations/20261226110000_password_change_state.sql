-- +goose Up
ALTER TABLE users ADD COLUMN auth_version BIGINT NOT NULL DEFAULT 0 CHECK (auth_version >= 0);
ALTER TABLE users ADD COLUMN wrapped_vault_key JSONB CHECK (wrapped_vault_key IS NULL OR jsonb_typeof(wrapped_vault_key) = 'object');

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE auth_version <> 0 OR wrapped_vault_key IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot roll back password-change state after it has been used';
    END IF;
END
$$;
-- +goose StatementEnd
ALTER TABLE users DROP COLUMN wrapped_vault_key;
ALTER TABLE users DROP COLUMN auth_version;
