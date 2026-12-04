CREATE TABLE staff_roles (
  role_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL UNIQUE,
  CONSTRAINT staff_roles_key_check CHECK (
    role_key IN (
      'admin',
      'social_worker',
      'caregiver',
      'nurse',
      'finance',
      'maintenance',
      'cook'
    )
  )
);

INSERT INTO staff_roles (role_key, display_name)
VALUES
  ('admin', 'Administrator'),
  ('social_worker', 'Social Worker'),
  ('caregiver', 'Caregiver'),
  ('nurse', 'Nurse'),
  ('finance', 'Finance'),
  ('maintenance', 'Maintenance'),
  ('cook', 'Cook');

CREATE TABLE staff_accounts (
  id UUID PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NOT NULL,
  phone VARCHAR(32),
  gender VARCHAR(32),
  role_key TEXT NOT NULL REFERENCES staff_roles (role_key) ON UPDATE RESTRICT ON DELETE RESTRICT,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  reactivated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT staff_accounts_name_check CHECK (length(btrim(full_name)) BETWEEN 2 AND 120),
  CONSTRAINT staff_accounts_email_normalized_check CHECK (email = lower(btrim(email))),
  CONSTRAINT staff_accounts_status_check CHECK (status IN ('active', 'deactivated'))
);

CREATE UNIQUE INDEX staff_accounts_email_unique ON staff_accounts (email);

CREATE TABLE staff_sessions (
  id UUID PRIMARY KEY,
  staff_account_id UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  access_context TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT staff_sessions_context_check CHECK (access_context IN ('mis', 'outdoor')),
  CONSTRAINT staff_sessions_token_hash_check CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT staff_sessions_expiration_check CHECK (expires_at > created_at)
);

CREATE INDEX staff_sessions_account_expiry_idx
  ON staff_sessions (staff_account_id, expires_at);

CREATE INDEX staff_sessions_active_expiry_idx
  ON staff_sessions (expires_at)
  WHERE revoked_at IS NULL;
