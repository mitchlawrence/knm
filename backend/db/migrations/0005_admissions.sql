CREATE SEQUENCE admission_number_seq START 1;

CREATE TABLE admissions (
  id UUID PRIMARY KEY,
  admission_number VARCHAR(16) NOT NULL UNIQUE,
  applicant_name VARCHAR(160) NOT NULL,
  name_status TEXT NOT NULL,
  sex TEXT NOT NULL,
  referral_source TEXT NOT NULL,
  referred_by VARCHAR(160),
  referral_date DATE NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress',
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  updated_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT admissions_name_check CHECK (length(btrim(applicant_name)) BETWEEN 2 AND 160),
  CONSTRAINT admissions_name_status_check CHECK (name_status IN ('known', 'assigned', 'unknown')),
  CONSTRAINT admissions_sex_check CHECK (sex IN ('female', 'male', 'unknown')),
  CONSTRAINT admissions_referral_source_check CHECK (
    referral_source IN ('family', 'barangay', 'police', 'hospital', 'self', 'other')
  ),
  CONSTRAINT admissions_referred_by_check CHECK (
    referred_by IS NULL OR length(btrim(referred_by)) BETWEEN 2 AND 160
  ),
  CONSTRAINT admissions_reason_check CHECK (length(btrim(reason)) BETWEEN 5 AND 2000),
  CONSTRAINT admissions_status_check CHECK (status IN ('in_progress', 'declined', 'withdrawn')),
  CONSTRAINT admissions_closed_at_check CHECK (
    (status = 'in_progress' AND closed_at IS NULL)
    OR (status IN ('declined', 'withdrawn') AND closed_at IS NOT NULL)
  )
);

CREATE INDEX admissions_status_referral_date_idx
  ON admissions (status, referral_date DESC, created_at DESC);
