CREATE SEQUENCE staff_number_seq START 1;
CREATE SEQUENCE donor_number_seq START 1;
CREATE SEQUENCE donation_number_seq START 1;
CREATE SEQUENCE income_number_seq START 1;
CREATE SEQUENCE outdoor_visit_number_seq START 1;

ALTER TABLE staff_accounts
  ADD COLUMN staff_number VARCHAR(16),
  ADD COLUMN last_sign_in_at TIMESTAMPTZ;

WITH numbered_staff AS (
  SELECT
    id,
    CASE role_key
      WHEN 'admin' THEN 'ADM'
      WHEN 'social_worker' THEN 'SW'
      WHEN 'caregiver' THEN 'CG'
      WHEN 'nurse' THEN 'NUR'
      WHEN 'finance' THEN 'FIN'
      WHEN 'maintenance' THEN 'MNT'
      WHEN 'cook' THEN 'CK'
      ELSE 'USR'
    END AS role_prefix,
    row_number() OVER (PARTITION BY role_key ORDER BY created_at, id) AS role_number
  FROM staff_accounts
)
UPDATE staff_accounts AS account
SET staff_number = numbered_staff.role_prefix || '-' || lpad(numbered_staff.role_number::text, 4, '0')
FROM numbered_staff
WHERE account.id = numbered_staff.id;

ALTER TABLE staff_accounts
  ALTER COLUMN staff_number SET NOT NULL,
  ADD CONSTRAINT staff_accounts_staff_number_check
    CHECK (staff_number ~ '^[A-Z]{2,4}-[0-9]{4,}$');

CREATE UNIQUE INDEX staff_accounts_staff_number_unique
  ON staff_accounts (staff_number);

ALTER TABLE staff_roles
  DROP CONSTRAINT staff_roles_key_check,
  ADD COLUMN is_system BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN staff_id_prefix VARCHAR(4) NOT NULL DEFAULT 'USR',
  ADD COLUMN description VARCHAR(300) NOT NULL DEFAULT '',
  ADD CONSTRAINT staff_roles_key_check
    CHECK (role_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  ADD CONSTRAINT staff_roles_prefix_check
    CHECK (staff_id_prefix ~ '^[A-Z]{2,4}$'),
  ADD CONSTRAINT staff_roles_description_check
    CHECK (length(description) <= 300);

UPDATE staff_roles
SET staff_id_prefix = CASE role_key
      WHEN 'admin' THEN 'ADM'
      WHEN 'social_worker' THEN 'SW'
      WHEN 'caregiver' THEN 'CG'
      WHEN 'nurse' THEN 'NUR'
      WHEN 'finance' THEN 'FIN'
      WHEN 'maintenance' THEN 'MNT'
      WHEN 'cook' THEN 'CK'
      ELSE 'USR'
    END,
    description = CASE role_key
      WHEN 'admin' THEN 'Full access to system administration and operational modules.'
      WHEN 'social_worker' THEN 'Resident admissions, registration, and case management.'
      WHEN 'caregiver' THEN 'Resident support, outdoor movement monitoring, and assigned tasks.'
      WHEN 'nurse' THEN 'Resident health assessments, prescriptions, and related records.'
      WHEN 'finance' THEN 'Donations, income, inventory approvals, and financial reports.'
      WHEN 'maintenance' THEN 'Maintenance schedules, tasks, assets, and issue reports.'
      WHEN 'cook' THEN 'Food supply requests and maintenance issue reports.'
      ELSE 'Custom staff role.'
    END;

CREATE TABLE staff_role_counters (
  role_key TEXT PRIMARY KEY
    REFERENCES staff_roles (role_key) ON UPDATE RESTRICT ON DELETE RESTRICT,
  next_number BIGINT NOT NULL CHECK (next_number > 0)
);

INSERT INTO staff_role_counters (role_key, next_number)
SELECT role.role_key, count(account.id) + 1
FROM staff_roles AS role
LEFT JOIN staff_accounts AS account ON account.role_key = role.role_key
GROUP BY role.role_key;

CREATE TABLE system_permission_catalog (
  permission_key TEXT PRIMARY KEY,
  module_key VARCHAR(40) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  action_key VARCHAR(40) NOT NULL,
  display_order SMALLINT NOT NULL,
  CONSTRAINT system_permission_key_check
    CHECK (permission_key ~ '^[a-z][a-z0-9_.]{2,79}$'),
  CONSTRAINT system_permission_module_check
    CHECK (module_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT system_permission_label_check
    CHECK (length(btrim(display_name)) BETWEEN 2 AND 120),
  CONSTRAINT system_permission_action_check
    CHECK (length(btrim(action_key)) BETWEEN 2 AND 40)
);

INSERT INTO system_permission_catalog
  (permission_key, module_key, display_name, action_key, display_order)
VALUES
  ('residents.view', 'residents', 'View resident information', 'view', 10),
  ('residents.manage', 'residents', 'Manage resident profiles and cases', 'manage', 20),
  ('admissions.view', 'admissions', 'View admissions', 'view', 30),
  ('admissions.manage', 'admissions', 'Manage admissions', 'manage', 40),
  ('health.view', 'health', 'View health records', 'view', 50),
  ('health.manage', 'health', 'Record assessments and prescriptions', 'manage', 60),
  ('rooms.view', 'rooms', 'View rooms and occupancy', 'view', 70),
  ('rooms.manage', 'rooms', 'Manage rooms and resident assignments', 'manage', 80),
  ('maintenance.view', 'maintenance', 'View maintenance tasks', 'view', 90),
  ('maintenance.report', 'maintenance', 'Report maintenance issues', 'report', 100),
  ('maintenance.work', 'maintenance', 'Work on assigned maintenance tasks', 'work', 110),
  ('maintenance.manage', 'maintenance', 'Manage schedules and maintenance tasks', 'manage', 120),
  ('inventory.view', 'inventory', 'View supply inventory', 'view', 130),
  ('inventory.manage', 'inventory', 'Manage items, stock, categories and units', 'manage', 140),
  ('inventory.consume', 'inventory', 'Record supply consumption', 'consume', 150),
  ('assets.view', 'assets', 'View asset records', 'view', 160),
  ('assets.manage', 'assets', 'Manage assets and their status', 'manage', 170),
  ('donations.view', 'donations', 'View donations and income', 'view', 180),
  ('donations.manage', 'donations', 'Record and manage donations and income', 'manage', 190),
  ('outdoor.view', 'outdoor', 'View outdoor movement logs and performance', 'view', 200),
  ('system.users.manage', 'system', 'Manage staff accounts and role permissions', 'manage', 210),
  ('system.database.manage', 'system', 'Manage backups, reference lists and settings', 'manage', 220),
  ('system.activity.view', 'system', 'View and export activity logs', 'view', 230),
  ('reports.residents', 'reports', 'Generate resident and admission reports', 'generate', 240),
  ('reports.health', 'reports', 'Generate health reports', 'generate', 250),
  ('reports.rooms', 'reports', 'Generate room occupancy reports', 'generate', 260),
  ('reports.maintenance', 'reports', 'Generate maintenance reports', 'generate', 270),
  ('reports.inventory', 'reports', 'Generate inventory reports', 'generate', 280),
  ('reports.donations', 'reports', 'Generate donation and income reports', 'generate', 290),
  ('reports.outdoor', 'reports', 'Generate outdoor movement reports', 'generate', 300),
  ('reports.activity', 'reports', 'Generate system activity reports', 'generate', 310);

CREATE TABLE staff_role_permissions (
  role_key TEXT NOT NULL
    REFERENCES staff_roles (role_key) ON UPDATE RESTRICT ON DELETE RESTRICT,
  permission_key TEXT NOT NULL
    REFERENCES system_permission_catalog (permission_key) ON UPDATE RESTRICT ON DELETE RESTRICT,
  allowed BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_key, permission_key)
);

INSERT INTO staff_role_permissions (role_key, permission_key, allowed)
SELECT role.role_key, permission.permission_key,
  CASE
    WHEN role.role_key = 'admin' THEN true
    WHEN role.role_key = 'social_worker' THEN permission.permission_key IN (
      'residents.view', 'residents.manage', 'admissions.view', 'admissions.manage',
      'rooms.view', 'maintenance.view', 'maintenance.report', 'reports.residents'
    )
    WHEN role.role_key = 'nurse' THEN permission.permission_key IN (
      'residents.view', 'admissions.view', 'health.view', 'health.manage',
      'rooms.view', 'maintenance.view', 'maintenance.report', 'reports.health'
    )
    WHEN role.role_key = 'caregiver' THEN permission.permission_key IN (
      'rooms.view', 'maintenance.view', 'maintenance.report', 'maintenance.work',
      'assets.view', 'outdoor.view', 'reports.outdoor'
    )
    WHEN role.role_key = 'finance' THEN permission.permission_key IN (
      'inventory.view', 'inventory.manage', 'inventory.consume',
      'assets.view', 'donations.view', 'donations.manage',
      'reports.inventory', 'reports.donations'
    )
    WHEN role.role_key = 'maintenance' THEN permission.permission_key IN (
      'rooms.view', 'maintenance.view', 'maintenance.report', 'maintenance.work',
      'maintenance.manage', 'assets.view', 'assets.manage', 'reports.maintenance'
    )
    WHEN role.role_key = 'cook' THEN permission.permission_key IN (
      'inventory.view', 'maintenance.view', 'maintenance.report'
    )
    ELSE false
  END
FROM staff_roles AS role
CROSS JOIN system_permission_catalog AS permission;

CREATE TABLE system_reference_values (
  list_key VARCHAR(40) NOT NULL,
  value_key VARCHAR(64) NOT NULL,
  label VARCHAR(120) NOT NULL,
  description VARCHAR(500),
  active BOOLEAN NOT NULL DEFAULT true,
  fixed BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (list_key, value_key),
  CONSTRAINT system_reference_list_key_check
    CHECK (list_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT system_reference_value_key_check
    CHECK (value_key ~ '^[a-z0-9][a-z0-9_]{0,63}$'),
  CONSTRAINT system_reference_label_check
    CHECK (length(btrim(label)) BETWEEN 2 AND 120),
  CONSTRAINT system_reference_description_check
    CHECK (description IS NULL OR length(description) <= 500)
);

CREATE INDEX system_reference_values_active_idx
  ON system_reference_values (list_key, active, label);

INSERT INTO system_reference_values
  (list_key, value_key, label, description, fixed)
VALUES
  ('case_types', 'abandoned', 'Abandoned', 'Left by family or caretaker with no one responsible for them', false),
  ('case_types', 'neglected', 'Neglected', 'Has family, but basic needs and care were not provided', false),
  ('case_types', 'homeless', 'Homeless', 'Living on the street or without a fixed shelter', false),
  ('case_types', 'found_wandering', 'Found wandering', 'Found lost or disoriented; identity or home unknown', false),
  ('case_types', 'indigent', 'Indigent', 'No income or means of support and no capable relatives', false),
  ('case_types', 'family_referred', 'Family-referred', 'Placed by relatives who can no longer provide care', false),
  ('case_types', 'other', 'Other', NULL, false),
  ('conditions_allergies', 'hypertension', 'Hypertension', NULL, false),
  ('conditions_allergies', 'diabetes', 'Diabetes mellitus', NULL, false),
  ('conditions_allergies', 'dementia', 'Dementia or memory concern', NULL, false),
  ('conditions_allergies', 'arthritis', 'Arthritis', NULL, false),
  ('conditions_allergies', 'heart_condition', 'Heart condition', NULL, false),
  ('conditions_allergies', 'respiratory_condition', 'Respiratory condition', NULL, false),
  ('conditions_allergies', 'vision_impairment', 'Vision impairment', NULL, false),
  ('conditions_allergies', 'hearing_impairment', 'Hearing impairment', NULL, false),
  ('conditions_allergies', 'history_of_stroke', 'History of stroke', NULL, false),
  ('conditions_allergies', 'osteoporosis', 'Osteoporosis', NULL, false),
  ('conditions_allergies', 'penicillin_allergy', 'Penicillin allergy', NULL, false),
  ('medicines', 'amlodipine_5mg', 'Amlodipine 5 mg', 'Tablet', false),
  ('medicines', 'ascorbic_acid_500mg', 'Ascorbic acid 500 mg', 'Tablet', false),
  ('medicines', 'calcium_vitamin_d', 'Calcium carbonate with vitamin D3', 'Tablet', false),
  ('referral_sources', 'family', 'Family or relative', NULL, true),
  ('referral_sources', 'barangay', 'Barangay', NULL, true),
  ('referral_sources', 'police', 'Police', NULL, true),
  ('referral_sources', 'hospital', 'Hospital', NULL, true),
  ('referral_sources', 'self', 'Walk-in / self', NULL, true),
  ('referral_sources', 'other', 'Other', NULL, true),
  ('document_types', 'birth_certificate', 'Birth certificate', NULL, true),
  ('document_types', 'baptismal_certificate', 'Baptismal certificate', NULL, true),
  ('document_types', 'valid_id', 'Valid ID', NULL, true),
  ('document_types', 'referral_letter', 'Referral letter', NULL, true),
  ('document_types', 'medical_certificate', 'Medical certificate', NULL, true),
  ('document_types', 'other', 'Other document', NULL, true),
  ('departments', 'kitchen', 'Kitchen', NULL, true),
  ('departments', 'nursing_station', 'Nursing station', NULL, true),
  ('departments', 'housekeeping', 'Housekeeping', NULL, true),
  ('departments', 'laundry', 'Laundry', NULL, true),
  ('departments', 'maintenance', 'Maintenance', NULL, true),
  ('departments', 'office', 'Office', NULL, true),
  ('departments', 'chapel', 'Chapel', NULL, true),
  ('donation_types', 'cash', 'Cash', NULL, true),
  ('donation_types', 'cheque', 'Cheque', NULL, true),
  ('donation_types', 'bank_transfer', 'Bank transfer', NULL, true),
  ('donation_types', 'e_wallet', 'E-wallet', NULL, true),
  ('donation_types', 'gift_check', 'Gift check', NULL, true),
  ('donation_types', 'in_kind_goods', 'In-kind goods', NULL, true),
  ('donation_types', 'in_kind_equipment', 'In-kind equipment', NULL, true),
  ('income_categories', 'fundraising', 'Fundraising', NULL, true),
  ('income_categories', 'grant_subsidy', 'Grant or subsidy', NULL, true),
  ('income_categories', 'parish_support', 'Parish or diocese support', NULL, true),
  ('income_categories', 'sales', 'Sales (bazaar, crafts)', NULL, true),
  ('income_categories', 'other', 'Other income', NULL, true),
  ('outing_purposes', 'church_activity', 'Church or parish activity', NULL, true),
  ('outing_purposes', 'medical_checkup', 'Medical check-up', NULL, true),
  ('outing_purposes', 'recreational_outing', 'Recreational outing', NULL, true),
  ('outing_purposes', 'family_visit', 'Family visit', NULL, true),
  ('outing_purposes', 'errand', 'Errand', NULL, true),
  ('outing_purposes', 'other', 'Other', NULL, true);

CREATE TABLE system_settings (
  setting_key VARCHAR(60) PRIMARY KEY,
  display_name VARCHAR(120) NOT NULL,
  description VARCHAR(500) NOT NULL,
  numeric_value INTEGER NOT NULL,
  minimum_value INTEGER NOT NULL,
  maximum_value INTEGER NOT NULL,
  updated_by UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT system_setting_key_check
    CHECK (setting_key ~ '^[a-z][a-z0-9_]{2,59}$'),
  CONSTRAINT system_setting_label_check
    CHECK (length(btrim(display_name)) BETWEEN 2 AND 120),
  CONSTRAINT system_setting_description_check
    CHECK (length(btrim(description)) BETWEEN 2 AND 500),
  CONSTRAINT system_setting_bounds_check
    CHECK (minimum_value <= maximum_value AND numeric_value BETWEEN minimum_value AND maximum_value)
);

INSERT INTO system_settings
  (setting_key, display_name, description, numeric_value, minimum_value, maximum_value)
VALUES
  ('face_match_accept_percent', 'Face match confirmation threshold', 'Minimum match confidence to propose a resident match; caregiver confirmation is still required.', 80, 50, 100),
  ('face_match_retry_percent', 'Face match retry threshold', 'Scores below this threshold are treated as no reliable match.', 40, 0, 79),
  ('manual_search_failure_threshold', 'Failures before manual search', 'Both face and QR methods must reach this number of failed attempts before manual search is offered.', 20, 20, 50),
  ('identification_max_failures', 'Maximum failures per method', 'Maximum failed attempts recorded for either face or QR identification in one session.', 50, 20, 50),
  ('outdoor_overdue_minutes', 'Outdoor overdue grace period', 'Minutes after the expected return time before a movement is marked overdue.', 15, 1, 1440),
  ('outdoor_portal_idle_minutes', 'Outdoor portal inactivity lock', 'Minutes of inactivity before the separate caregiver portal returns to sign-in.', 5, 1, 60),
  ('backup_schedule_enabled', 'Nightly backup schedule', 'Set to 1 to run an automatic backup once each day.', 1, 0, 1),
  ('backup_retention_days', 'Backup retention period', 'Completed backups older than this number of days are removed automatically.', 30, 1, 365);

CREATE TABLE database_backups (
  id UUID PRIMARY KEY,
  filename VARCHAR(80) NOT NULL UNIQUE,
  size_bytes BIGINT NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  created_by UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT database_backup_filename_check CHECK (filename ~ '^knm-[0-9a-f-]{36}\.dump$'),
  CONSTRAINT database_backup_size_check CHECK (size_bytes > 0),
  CONSTRAINT database_backup_hash_check CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT database_backup_status_check CHECK (status IN ('completed'))
);

CREATE INDEX database_backups_expiry_idx
  ON database_backups (expires_at, created_at DESC);

CREATE TABLE donors (
  id UUID PRIMARY KEY,
  donor_number VARCHAR(16) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  donor_type TEXT NOT NULL DEFAULT 'individual',
  email VARCHAR(254),
  phone VARCHAR(32),
  address VARCHAR(300),
  notes VARCHAR(1000),
  status TEXT NOT NULL DEFAULT 'active',
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT donor_number_check CHECK (donor_number ~ '^DNR-[0-9]{4,}$'),
  CONSTRAINT donor_display_name_check CHECK (length(btrim(display_name)) BETWEEN 2 AND 160),
  CONSTRAINT donor_type_check CHECK (donor_type IN ('individual', 'organization', 'anonymous')),
  CONSTRAINT donor_email_check CHECK (email IS NULL OR length(btrim(email)) <= 254),
  CONSTRAINT donor_status_check CHECK (status IN ('active', 'deactivated')),
  CONSTRAINT donor_notes_check CHECK (notes IS NULL OR length(notes) <= 1000)
);

CREATE INDEX donors_status_name_idx ON donors (status, display_name);

CREATE TABLE donations (
  id UUID PRIMARY KEY,
  donation_number VARCHAR(16) NOT NULL UNIQUE,
  donor_id UUID REFERENCES donors (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  donor_name_snapshot VARCHAR(160) NOT NULL,
  donation_type TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  amount_php NUMERIC(12, 2),
  description VARCHAR(1000) NOT NULL,
  reference_number VARCHAR(120),
  status TEXT NOT NULL DEFAULT 'received',
  void_reason VARCHAR(500),
  voided_by UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  voided_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT donation_number_check CHECK (donation_number ~ '^DON-[0-9]{4,}$'),
  CONSTRAINT donation_type_check
    CHECK (donation_type IN ('cash', 'cheque', 'bank_transfer', 'e_wallet', 'gift_check', 'in_kind_goods', 'in_kind_equipment')),
  CONSTRAINT donation_amount_check CHECK (amount_php IS NULL OR amount_php >= 0),
  CONSTRAINT donation_description_check CHECK (length(btrim(description)) BETWEEN 2 AND 1000),
  CONSTRAINT donation_money_amount_check CHECK (
    donation_type NOT IN ('cash', 'cheque', 'bank_transfer', 'e_wallet', 'gift_check')
    OR (amount_php IS NOT NULL AND amount_php > 0)
  ),
  CONSTRAINT donation_status_check CHECK (status IN ('received', 'void')),
  CONSTRAINT donation_void_check CHECK (
    (status = 'void' AND length(btrim(coalesce(void_reason, ''))) BETWEEN 2 AND 500 AND voided_by IS NOT NULL AND voided_at IS NOT NULL)
    OR (status = 'received' AND void_reason IS NULL AND voided_by IS NULL AND voided_at IS NULL)
  )
);

CREATE INDEX donations_received_type_idx ON donations (received_at DESC, donation_type, status);
CREATE INDEX donations_donor_history_idx ON donations (donor_id, received_at DESC)
  WHERE donor_id IS NOT NULL;

CREATE TABLE donation_items (
  id UUID PRIMARY KEY,
  donation_id UUID NOT NULL REFERENCES donations (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  item_description VARCHAR(200) NOT NULL,
  quantity NUMERIC(12, 3) NOT NULL,
  unit_label VARCHAR(40) NOT NULL,
  estimated_value_php NUMERIC(12, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT donation_item_description_check CHECK (length(btrim(item_description)) BETWEEN 2 AND 200),
  CONSTRAINT donation_item_quantity_check CHECK (quantity > 0),
  CONSTRAINT donation_item_unit_check CHECK (length(btrim(unit_label)) BETWEEN 1 AND 40),
  CONSTRAINT donation_item_value_check CHECK (estimated_value_php IS NULL OR estimated_value_php >= 0)
);

CREATE INDEX donation_items_donation_idx ON donation_items (donation_id);

CREATE TABLE gift_checks (
  id UUID PRIMARY KEY,
  donation_id UUID NOT NULL UNIQUE REFERENCES donations (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  check_number VARCHAR(80),
  issuing_bank VARCHAR(120),
  expires_on DATE,
  status TEXT NOT NULL DEFAULT 'available',
  redeemed_at TIMESTAMPTZ,
  notes VARCHAR(500),
  CONSTRAINT gift_check_status_check CHECK (status IN ('available', 'redeemed', 'void')),
  CONSTRAINT gift_check_redemption_check CHECK (
    (status = 'redeemed' AND redeemed_at IS NOT NULL)
    OR (status <> 'redeemed' AND redeemed_at IS NULL)
  ),
  CONSTRAINT gift_check_notes_check CHECK (notes IS NULL OR length(notes) <= 500)
);

CREATE INDEX gift_checks_status_expiry_idx ON gift_checks (status, expires_on);

CREATE TABLE other_income (
  id UUID PRIMARY KEY,
  income_number VARCHAR(16) NOT NULL UNIQUE,
  category_key VARCHAR(64) NOT NULL,
  received_on DATE NOT NULL,
  amount_php NUMERIC(12, 2) NOT NULL,
  source_name VARCHAR(160),
  description VARCHAR(1000) NOT NULL,
  status TEXT NOT NULL DEFAULT 'received',
  void_reason VARCHAR(500),
  voided_by UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  voided_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT other_income_number_check CHECK (income_number ~ '^INC-[0-9]{4,}$'),
  CONSTRAINT other_income_amount_check CHECK (amount_php > 0),
  CONSTRAINT other_income_description_check CHECK (length(btrim(description)) BETWEEN 2 AND 1000),
  CONSTRAINT other_income_status_check CHECK (status IN ('received', 'void')),
  CONSTRAINT other_income_void_check CHECK (
    (status = 'void' AND length(btrim(coalesce(void_reason, ''))) BETWEEN 2 AND 500 AND voided_by IS NOT NULL AND voided_at IS NOT NULL)
    OR (status = 'received' AND void_reason IS NULL AND voided_by IS NULL AND voided_at IS NULL)
  )
);

CREATE INDEX other_income_received_idx ON other_income (received_on DESC, category_key, status);

CREATE TABLE outdoor_visits (
  id UUID PRIMARY KEY,
  visit_number VARCHAR(16) NOT NULL UNIQUE,
  resident_id UUID NOT NULL REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  purpose_key VARCHAR(64) NOT NULL,
  purpose_other_detail VARCHAR(160),
  destination VARCHAR(200),
  accompanying_staff VARCHAR(160) NOT NULL,
  expected_return_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'outside',
  checked_out_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_out_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  checked_in_at TIMESTAMPTZ,
  checked_in_by UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  notes VARCHAR(1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT outdoor_visit_number_check CHECK (visit_number ~ '^OUT-[0-9]{4,}$'),
  CONSTRAINT outdoor_visit_purpose_other_check CHECK (
    (purpose_key = 'other' AND length(btrim(coalesce(purpose_other_detail, ''))) BETWEEN 2 AND 160)
    OR (purpose_key <> 'other' AND purpose_other_detail IS NULL)
  ),
  CONSTRAINT outdoor_visit_staff_check CHECK (length(btrim(accompanying_staff)) BETWEEN 2 AND 160),
  CONSTRAINT outdoor_visit_return_check CHECK (
    (status = 'outside' AND checked_in_at IS NULL AND checked_in_by IS NULL)
    OR (status = 'returned' AND checked_in_at IS NOT NULL AND checked_in_by IS NOT NULL AND checked_in_at >= checked_out_at)
    OR (status = 'cancelled' AND checked_in_at IS NULL AND checked_in_by IS NULL)
  ),
  CONSTRAINT outdoor_visit_expected_return_check CHECK (expected_return_at >= checked_out_at),
  CONSTRAINT outdoor_visit_status_check CHECK (status IN ('outside', 'returned', 'cancelled')),
  CONSTRAINT outdoor_visit_notes_check CHECK (notes IS NULL OR length(notes) <= 1000)
);

CREATE UNIQUE INDEX outdoor_visits_resident_outside_idx
  ON outdoor_visits (resident_id)
  WHERE status = 'outside';
CREATE INDEX outdoor_visits_status_return_idx
  ON outdoor_visits (status, expected_return_at);
CREATE INDEX outdoor_visits_history_idx
  ON outdoor_visits (checked_out_at DESC, resident_id);

CREATE TABLE outdoor_movement_events (
  id UUID PRIMARY KEY,
  visit_id UUID NOT NULL REFERENCES outdoor_visits (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  movement_type TEXT NOT NULL,
  identification_method TEXT NOT NULL,
  confidence_percent NUMERIC(5, 2),
  recorded_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT outdoor_movement_type_check CHECK (movement_type IN ('out', 'in')),
  CONSTRAINT outdoor_identification_method_check CHECK (identification_method IN ('face', 'qr', 'manual')),
  CONSTRAINT outdoor_confidence_check CHECK (confidence_percent IS NULL OR confidence_percent BETWEEN 0 AND 100)
);

CREATE UNIQUE INDEX outdoor_movement_visit_direction_unique
  ON outdoor_movement_events (visit_id, movement_type);
CREATE INDEX outdoor_movement_history_idx
  ON outdoor_movement_events (occurred_at DESC, movement_type);

CREATE TABLE outdoor_identification_attempts (
  id UUID PRIMARY KEY,
  session_id UUID NOT NULL,
  method TEXT NOT NULL,
  successful BOOLEAN NOT NULL,
  resident_id UUID REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  confidence_percent NUMERIC(5, 2),
  recorded_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT outdoor_attempt_method_check CHECK (method IN ('face', 'qr', 'manual')),
  CONSTRAINT outdoor_attempt_success_check CHECK (
    (successful AND resident_id IS NOT NULL)
    OR (NOT successful AND resident_id IS NULL)
  ),
  CONSTRAINT outdoor_attempt_confidence_check CHECK (confidence_percent IS NULL OR confidence_percent BETWEEN 0 AND 100)
);

CREATE INDEX outdoor_identification_attempts_history_idx
  ON outdoor_identification_attempts (attempted_at DESC, method, successful);

CREATE TABLE system_activity_logs (
  id UUID PRIMARY KEY,
  staff_account_id UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  staff_name_snapshot VARCHAR(120) NOT NULL,
  staff_role_snapshot VARCHAR(64) NOT NULL,
  module_key VARCHAR(40) NOT NULL,
  action_key VARCHAR(32) NOT NULL,
  description VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT activity_staff_name_check CHECK (length(btrim(staff_name_snapshot)) BETWEEN 2 AND 120),
  CONSTRAINT activity_module_check CHECK (module_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT activity_action_check CHECK (action_key IN ('create', 'update', 'status', 'backup', 'sign_in', 'export', 'restore')),
  CONSTRAINT activity_description_check CHECK (length(btrim(description)) BETWEEN 2 AND 500)
);

CREATE INDEX system_activity_created_idx ON system_activity_logs (created_at DESC);
CREATE INDEX system_activity_module_created_idx
  ON system_activity_logs (module_key, created_at DESC);
CREATE INDEX system_activity_staff_created_idx
  ON system_activity_logs (staff_account_id, created_at DESC)
  WHERE staff_account_id IS NOT NULL;

CREATE FUNCTION prevent_system_activity_log_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'System activity logs are append-only.';
END;
$$;

CREATE TRIGGER system_activity_logs_immutable
BEFORE UPDATE OR DELETE ON system_activity_logs
FOR EACH ROW
EXECUTE FUNCTION prevent_system_activity_log_mutation();

INSERT INTO donors (id, donor_number, display_name, donor_type, created_by)
SELECT gen_random_uuid(),
       'DNR-' || lpad(nextval('donor_number_seq')::text, 4, '0'),
       sample.display_name,
       'individual',
       admin.id
FROM (VALUES ('Sample Donor One'), ('Sample Donor Two')) AS sample(display_name)
CROSS JOIN LATERAL (
  SELECT id FROM staff_accounts
  WHERE role_key = 'admin' AND status = 'active'
  ORDER BY created_at, id
  LIMIT 1
) AS admin;

INSERT INTO donations (
  id, donation_number, donor_id, donor_name_snapshot, donation_type,
  amount_php, description, created_by
)
SELECT gen_random_uuid(),
       'DON-' || lpad(nextval('donation_number_seq')::text, 4, '0'),
       donor.id,
       donor.display_name,
       sample.donation_type,
       sample.amount_php,
       sample.description,
       donor.created_by
FROM (
  VALUES
    ('Sample Donor One', 'cash', 2500.00::NUMERIC, 'Sample monetary donation'),
    ('Sample Donor Two', 'in_kind_goods', 1200.00::NUMERIC, 'Sample in-kind household supplies')
) AS sample(display_name, donation_type, amount_php, description)
JOIN donors AS donor ON donor.display_name = sample.display_name;

INSERT INTO donations (
  id, donation_number, donor_id, donor_name_snapshot, donation_type,
  amount_php, description, created_by
)
SELECT gen_random_uuid(),
       'DON-' || lpad(nextval('donation_number_seq')::text, 4, '0'),
       donor.id,
       donor.display_name,
       'gift_check',
       2000.00,
       'Sample gift check',
       donor.created_by
FROM donors AS donor
WHERE donor.display_name = 'Sample Donor One';

INSERT INTO gift_checks (id, donation_id, check_number, issuing_bank, expires_on)
SELECT gen_random_uuid(), donation.id, 'SAMPLE-001', 'Sample Bank', current_date + 180
FROM donations AS donation
WHERE donation.description = 'Sample gift check';

INSERT INTO donation_items (id, donation_id, item_description, quantity, unit_label, estimated_value_php)
SELECT gen_random_uuid(), donation.id, 'Sample household supplies', 1, 'lot', 1200.00
FROM donations AS donation
WHERE donation.description = 'Sample in-kind household supplies';

INSERT INTO other_income (
  id, income_number, category_key, received_on, amount_php, source_name, description, created_by
)
SELECT gen_random_uuid(),
       'INC-' || lpad(nextval('income_number_seq')::text, 4, '0'),
       sample.category_key,
       current_date,
       sample.amount_php,
       sample.source_name,
       sample.description,
       admin.id
FROM (
  VALUES
    ('fundraising', 5000.00::NUMERIC, 'General community supporters', 'Sample fundraising income'),
    ('grant_subsidy', 10000.00::NUMERIC, 'Sample funding source', 'Sample grant or subsidy')
) AS sample(category_key, amount_php, source_name, description)
CROSS JOIN LATERAL (
  SELECT id FROM staff_accounts
  WHERE role_key = 'admin' AND status = 'active'
  ORDER BY created_at, id
  LIMIT 1
) AS admin;
