CREATE TABLE staff_password_reset_tokens (
  id UUID PRIMARY KEY,
  staff_account_id UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  CONSTRAINT staff_password_reset_token_hash_check
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT staff_password_reset_expiration_check
    CHECK (expires_at > created_at)
);

CREATE INDEX staff_password_reset_account_active_idx
  ON staff_password_reset_tokens (staff_account_id, expires_at)
  WHERE used_at IS NULL;

CREATE INDEX staff_password_reset_expiry_idx
  ON staff_password_reset_tokens (expires_at)
  WHERE used_at IS NULL;
