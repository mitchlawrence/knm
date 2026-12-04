CREATE SEQUENCE resident_case_number_seq START 1;

CREATE TABLE resident_cases (
  id UUID PRIMARY KEY,
  case_number VARCHAR(16) NOT NULL UNIQUE,
  admission_id UUID
    REFERENCES admissions (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  resident_id UUID
    REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'open',
  assigned_to UUID NOT NULL
    REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  family_tracing_date DATE,
  completed_at TIMESTAMPTZ,
  living_situation TEXT,
  place_found TEXT,
  circumstances TEXT,
  findings TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT resident_cases_status_check
    CHECK (status IN ('open', 'in_progress', 'completed', 'closed')),
  CONSTRAINT resident_cases_subject_check
    CHECK ((admission_id IS NOT NULL) <> (resident_id IS NOT NULL)),
  CONSTRAINT resident_cases_completion_check
    CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

CREATE UNIQUE INDEX resident_cases_admission_idx
  ON resident_cases (admission_id)
  WHERE admission_id IS NOT NULL;

CREATE UNIQUE INDEX resident_cases_resident_idx
  ON resident_cases (resident_id)
  WHERE resident_id IS NOT NULL;

INSERT INTO resident_cases (
  id, case_number, admission_id, status, assigned_to, assigned_at, circumstances
)
SELECT
  a.id,
  'CS-' || lpad(nextval('resident_case_number_seq')::text, 4, '0'),
  a.id,
  CASE
    WHEN a.status = 'in_progress' THEN 'open'
    WHEN a.status = 'admitted' THEN 'in_progress'
    ELSE 'closed'
  END,
  a.created_by,
  a.created_at,
  a.reason
FROM admissions a
ORDER BY a.created_at, a.admission_number;

INSERT INTO resident_cases (
  id, case_number, resident_id, status, assigned_to, assigned_at, circumstances
)
SELECT
  r.id,
  'CS-' || lpad(nextval('resident_case_number_seq')::text, 4, '0'),
  r.id,
  CASE WHEN r.status = 'discharged' THEN 'closed' ELSE 'open' END,
  r.created_by,
  r.created_at,
  r.discharge_reason
FROM residents r
WHERE NOT EXISTS (
  SELECT 1 FROM admissions a WHERE a.resident_id = r.id
)
ORDER BY r.created_at, r.resident_number;

CREATE INDEX resident_cases_status_assigned_idx
  ON resident_cases (status, assigned_to, updated_at DESC);

CREATE FUNCTION create_resident_case_for_admission() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO resident_cases (
    id, case_number, admission_id, assigned_to, assigned_at, circumstances
  )
  VALUES (
    NEW.id,
    'CS-' || lpad(nextval('resident_case_number_seq')::text, 4, '0'),
    NEW.id,
    NEW.created_by,
    NEW.created_at,
    NEW.reason
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER admissions_create_resident_case
AFTER INSERT ON admissions
FOR EACH ROW
EXECUTE FUNCTION create_resident_case_for_admission();

CREATE FUNCTION sync_resident_case_admission_status() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE resident_cases
  SET status = CASE
        WHEN NEW.status = 'admitted' THEN 'in_progress'
        WHEN NEW.status IN ('declined', 'withdrawn') THEN 'closed'
        ELSE status
      END,
      updated_at = now()
  WHERE admission_id = NEW.id
    AND status <> 'completed';
  RETURN NEW;
END;
$$;

CREATE TRIGGER admissions_sync_resident_case_status
AFTER UPDATE OF status ON admissions
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION sync_resident_case_admission_status();

ALTER TABLE resident_case_records
  ALTER COLUMN resident_id DROP NOT NULL,
  ADD COLUMN case_id UUID REFERENCES resident_cases (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD CONSTRAINT resident_case_record_subject_check
    CHECK (resident_id IS NOT NULL OR case_id IS NOT NULL);

UPDATE resident_case_records r
SET case_id = r.admission_id
WHERE r.admission_id IS NOT NULL;

UPDATE resident_case_records r
SET case_id = c.id
FROM resident_cases c
WHERE r.case_id IS NULL
  AND r.resident_id = c.resident_id;

CREATE INDEX resident_case_records_case_history_idx
  ON resident_case_records (case_id, recorded_at DESC)
  WHERE case_id IS NOT NULL;

CREATE TABLE resident_case_relatives (
  id UUID PRIMARY KEY,
  case_id UUID NOT NULL
    REFERENCES resident_cases (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  full_name VARCHAR(160) NOT NULL,
  relationship VARCHAR(120) NOT NULL,
  contact_number VARCHAR(40),
  address TEXT,
  contact_status TEXT NOT NULL DEFAULT 'not_contacted',
  last_contact_at TIMESTAMPTZ,
  notes TEXT,
  created_by UUID NOT NULL
    REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT resident_case_relative_name_check
    CHECK (length(btrim(full_name)) BETWEEN 2 AND 160),
  CONSTRAINT resident_case_relative_relationship_check
    CHECK (length(btrim(relationship)) BETWEEN 2 AND 120),
  CONSTRAINT resident_case_relative_contact_status_check
    CHECK (contact_status IN ('not_contacted', 'contacted', 'unreachable', 'declined'))
);

CREATE INDEX resident_case_relatives_case_idx
  ON resident_case_relatives (case_id, created_at);
