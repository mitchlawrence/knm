ALTER TABLE staff_sessions
  RENAME COLUMN token_hash TO refresh_token_hash;

ALTER TABLE staff_sessions
  RENAME CONSTRAINT staff_sessions_token_hash_key TO staff_sessions_refresh_token_hash_key;

ALTER TABLE staff_sessions
  RENAME CONSTRAINT staff_sessions_token_hash_check TO staff_sessions_refresh_token_hash_check;

UPDATE staff_sessions
SET revoked_at = COALESCE(revoked_at, now());
