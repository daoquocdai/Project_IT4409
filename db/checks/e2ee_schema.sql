-- Run with psql -v ON_ERROR_STOP=1 -f db/checks/e2ee_schema.sql after migration 20261009100000.
-- Parse the account and epoch joins without reading any account data.
BEGIN READ ONLY;

SELECT u.kdf, u.public_bundle, u.account_vault, p.key_id, p.public_key
FROM users AS u
LEFT JOIN prekeys AS p ON p.user_id = u.id
WHERE FALSE;

SELECT t.current_epoch_id, e.sender_id, e.recipient_id, e.bootstrap,
       b.user_id, b.key_backup, m.epoch_id
FROM threads AS t
JOIN e2ee_epochs AS e ON (e.thread_id, e.id) = (t.id, t.current_epoch_id)
LEFT JOIN e2ee_epoch_backups AS b ON b.epoch_id = e.id
LEFT JOIN messages AS m ON (m.thread_id, m.epoch_id) = (e.thread_id, e.id)
WHERE FALSE;

-- Verify that StoreEpochBackup can use its conflict target.
-- EXPLAIN without ANALYZE plans the insert but never executes it.
EXPLAIN (COSTS OFF)
INSERT INTO e2ee_epoch_backups (epoch_id, user_id, key_backup)
SELECT epoch_id, user_id, key_backup FROM e2ee_epoch_backups WHERE FALSE
ON CONFLICT (epoch_id, user_id) DO NOTHING;

ROLLBACK;
