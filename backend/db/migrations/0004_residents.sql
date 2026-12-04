CREATE SEQUENCE resident_number_seq START 1;

CREATE TABLE residents (
  id UUID PRIMARY KEY,
  resident_number VARCHAR(16) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  name_status TEXT NOT NULL,
  sex TEXT NOT NULL,
  birth_date DATE,
  birth_date_estimated BOOLEAN NOT NULL DEFAULT false,
  case_type TEXT NOT NULL,
  care_level TEXT NOT NULL,
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  updated_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT residents_name_check CHECK (length(btrim(full_name)) BETWEEN 2 AND 160),
  CONSTRAINT residents_name_status_check CHECK (name_status IN ('known', 'assigned', 'unknown')),
  CONSTRAINT residents_sex_check CHECK (sex IN ('female', 'male', 'unknown')),
  CONSTRAINT residents_estimated_birth_date_check CHECK (
    NOT birth_date_estimated OR birth_date IS NOT NULL
  ),
  CONSTRAINT residents_case_type_check CHECK (
    case_type IN ('abandoned', 'neglected', 'homeless', 'found_wandering', 'indigent', 'family_referred')
  ),
  CONSTRAINT residents_care_level_check CHECK (
    care_level IN ('independent', 'needs_assistance', 'wheelchair', 'bedridden')
  )
);
