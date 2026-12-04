ALTER TABLE admissions
  ADD COLUMN referral_source_other_detail TEXT,
  ADD COLUMN birth_date DATE,
  ADD COLUMN birth_date_estimated BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN birthplace TEXT,
  ADD COLUMN home_address TEXT,
  ADD COLUMN contact_number TEXT,
  ADD COLUMN emergency_contact_name TEXT,
  ADD COLUMN emergency_contact_relationship TEXT,
  ADD COLUMN emergency_contact_number TEXT,
  ADD COLUMN case_type TEXT,
  ADD COLUMN other_case_type_detail TEXT,
  ADD COLUMN care_level TEXT,
  ADD COLUMN resident_id UUID REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD COLUMN admitted_at TIMESTAMPTZ;

ALTER TABLE admissions
  DROP CONSTRAINT admissions_status_check,
  ADD CONSTRAINT admissions_status_check
    CHECK (status IN ('in_progress', 'declined', 'withdrawn', 'admitted')),
  DROP CONSTRAINT admissions_closed_at_check,
  ADD CONSTRAINT admissions_closed_at_check CHECK (
    (status = 'in_progress' AND closed_at IS NULL AND admitted_at IS NULL)
    OR (status IN ('declined', 'withdrawn') AND closed_at IS NOT NULL AND admitted_at IS NULL)
    OR (status = 'admitted' AND closed_at IS NOT NULL AND admitted_at IS NOT NULL)
  ),
  ADD CONSTRAINT admissions_birth_date_check
    CHECK (NOT birth_date_estimated OR birth_date IS NOT NULL),
  ADD CONSTRAINT admissions_case_type_check
    CHECK (
      case_type IS NULL
      OR case_type IN (
        'abandoned', 'neglected', 'homeless', 'found_wandering',
        'indigent', 'family_referred', 'other'
      )
    ),
  ADD CONSTRAINT admissions_care_level_check
    CHECK (
      care_level IS NULL
      OR care_level IN ('independent', 'needs_assistance', 'wheelchair', 'bedridden')
    ),
  ADD CONSTRAINT admissions_admitted_resident_check
    CHECK ((status = 'admitted') = (resident_id IS NOT NULL));

CREATE UNIQUE INDEX admissions_resident_id_idx
  ON admissions (resident_id)
  WHERE resident_id IS NOT NULL;

ALTER TABLE residents
  ADD COLUMN status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN admission_date DATE,
  ADD COLUMN discharged_at TIMESTAMPTZ,
  ADD COLUMN discharge_reason TEXT,
  ADD COLUMN birthplace VARCHAR(160),
  ADD COLUMN home_address TEXT,
  ADD COLUMN contact_number VARCHAR(40),
  ADD COLUMN emergency_contact_name VARCHAR(160),
  ADD COLUMN emergency_contact_relationship VARCHAR(120),
  ADD COLUMN emergency_contact_number VARCHAR(40),
  ADD COLUMN other_case_type_detail TEXT;

ALTER TABLE residents
  DROP CONSTRAINT residents_case_type_check,
  ADD CONSTRAINT residents_case_type_check
    CHECK (case_type IN (
      'abandoned', 'neglected', 'homeless', 'found_wandering',
      'indigent', 'family_referred', 'other'
    )),
  ADD CONSTRAINT residents_status_check CHECK (status IN ('active', 'discharged')),
  ADD CONSTRAINT residents_discharge_check CHECK (
    (status = 'active' AND discharged_at IS NULL)
    OR (status = 'discharged' AND discharged_at IS NOT NULL)
  );

CREATE INDEX residents_status_updated_idx
  ON residents (status, updated_at DESC);

ALTER TABLE admissions
  ADD CONSTRAINT admissions_referral_other_detail_check
    CHECK (
      referral_source <> 'other'
      OR length(btrim(coalesce(referral_source_other_detail, ''))) BETWEEN 2 AND 160
    ) NOT VALID,
  ADD CONSTRAINT admissions_case_type_detail_check
    CHECK (
      case_type IS NULL
      OR case_type <> 'other'
      OR length(btrim(coalesce(other_case_type_detail, ''))) BETWEEN 2 AND 160
    ) NOT VALID;

ALTER TABLE residents
  ADD CONSTRAINT residents_case_type_detail_check
    CHECK (
      case_type <> 'other'
      OR length(btrim(coalesce(other_case_type_detail, ''))) BETWEEN 2 AND 160
    ) NOT VALID;

CREATE TABLE rooms (
  id UUID PRIMARY KEY,
  room_code VARCHAR(40) NOT NULL UNIQUE,
  location VARCHAR(120) NOT NULL,
  capacity SMALLINT NOT NULL,
  resident_sex TEXT NOT NULL DEFAULT 'any',
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT rooms_code_check CHECK (length(btrim(room_code)) BETWEEN 1 AND 40),
  CONSTRAINT rooms_location_check CHECK (length(btrim(location)) BETWEEN 1 AND 120),
  CONSTRAINT rooms_capacity_check CHECK (capacity BETWEEN 1 AND 20),
  CONSTRAINT rooms_resident_sex_check CHECK (resident_sex IN ('female', 'male', 'any'))
);

CREATE TABLE room_assignments (
  id UUID PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES rooms (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  admission_id UUID REFERENCES admissions (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  resident_id UUID REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  assigned_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ,
  notes TEXT,
  CONSTRAINT room_assignment_subject_check
    CHECK ((admission_id IS NOT NULL) <> (resident_id IS NOT NULL)),
  CONSTRAINT room_assignment_release_check
    CHECK (released_at IS NULL OR released_at >= assigned_at)
);

CREATE UNIQUE INDEX room_assignment_open_admission_idx
  ON room_assignments (admission_id)
  WHERE admission_id IS NOT NULL AND released_at IS NULL;

CREATE UNIQUE INDEX room_assignment_open_resident_idx
  ON room_assignments (resident_id)
  WHERE resident_id IS NOT NULL AND released_at IS NULL;

CREATE INDEX room_assignment_room_history_idx
  ON room_assignments (room_id, assigned_at DESC);

CREATE TABLE health_assessments (
  id UUID PRIMARY KEY,
  admission_id UUID REFERENCES admissions (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  resident_id UUID REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  assessed_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  blood_pressure VARCHAR(20),
  temperature_c NUMERIC(4, 1),
  pulse_bpm SMALLINT,
  oxygen_saturation SMALLINT,
  medical_history TEXT NOT NULL,
  allergies TEXT NOT NULL,
  current_medications TEXT NOT NULL,
  mobility_notes TEXT NOT NULL,
  assessment_notes TEXT NOT NULL,
  CONSTRAINT health_assessment_subject_check
    CHECK ((admission_id IS NOT NULL) <> (resident_id IS NOT NULL)),
  CONSTRAINT health_assessment_temperature_check
    CHECK (temperature_c IS NULL OR temperature_c BETWEEN 25 AND 45),
  CONSTRAINT health_assessment_pulse_check
    CHECK (pulse_bpm IS NULL OR pulse_bpm BETWEEN 20 AND 250),
  CONSTRAINT health_assessment_oxygen_check
    CHECK (oxygen_saturation IS NULL OR oxygen_saturation BETWEEN 50 AND 100)
);

CREATE UNIQUE INDEX health_assessment_admission_idx
  ON health_assessments (admission_id)
  WHERE admission_id IS NOT NULL;

CREATE INDEX health_assessment_resident_history_idx
  ON health_assessments (resident_id, assessed_at DESC);

CREATE TABLE resident_prescriptions (
  id UUID PRIMARY KEY,
  resident_id UUID NOT NULL REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  medication_name VARCHAR(160) NOT NULL,
  dosage VARCHAR(120) NOT NULL,
  frequency VARCHAR(120) NOT NULL,
  instructions TEXT NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE,
  prescribed_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT prescription_name_check CHECK (length(btrim(medication_name)) BETWEEN 2 AND 160),
  CONSTRAINT prescription_dosage_check CHECK (length(btrim(dosage)) BETWEEN 1 AND 120),
  CONSTRAINT prescription_frequency_check CHECK (length(btrim(frequency)) BETWEEN 1 AND 120),
  CONSTRAINT prescription_date_check CHECK (ends_on IS NULL OR ends_on >= starts_on)
);

CREATE INDEX resident_prescriptions_history_idx
  ON resident_prescriptions (resident_id, starts_on DESC);

CREATE TABLE resident_case_records (
  id UUID PRIMARY KEY,
  resident_id UUID NOT NULL REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  admission_id UUID REFERENCES admissions (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  category TEXT NOT NULL,
  category_other_detail VARCHAR(160),
  details TEXT NOT NULL,
  outcome TEXT,
  recorded_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT resident_case_category_check
    CHECK (category IN ('intake', 'investigation', 'follow_up', 'discharge', 'other')),
  CONSTRAINT resident_case_category_other_check
    CHECK (
      category <> 'other'
      OR length(btrim(coalesce(category_other_detail, ''))) BETWEEN 2 AND 160
    ),
  CONSTRAINT resident_case_details_check CHECK (length(btrim(details)) BETWEEN 2 AND 4000),
  CONSTRAINT resident_case_outcome_check
    CHECK (outcome IS NULL OR length(btrim(outcome)) BETWEEN 2 AND 1000)
);

CREATE INDEX resident_case_history_idx
  ON resident_case_records (resident_id, recorded_at DESC);

CREATE TABLE resident_relatives (
  id UUID PRIMARY KEY,
  resident_id UUID NOT NULL REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  full_name VARCHAR(160) NOT NULL,
  relationship VARCHAR(120) NOT NULL,
  contact_number VARCHAR(40),
  address TEXT,
  is_emergency_contact BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT relative_name_check CHECK (length(btrim(full_name)) BETWEEN 2 AND 160),
  CONSTRAINT relative_relationship_check CHECK (length(btrim(relationship)) BETWEEN 2 AND 120)
);

CREATE INDEX resident_relatives_resident_idx ON resident_relatives (resident_id);

CREATE TABLE resident_documents (
  id UUID PRIMARY KEY,
  admission_id UUID REFERENCES admissions (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  resident_id UUID REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  document_type TEXT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(120) NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  other_detail VARCHAR(160),
  cloudinary_resource_type TEXT NOT NULL,
  cloudinary_format VARCHAR(20) NOT NULL,
  cloudinary_public_id VARCHAR(255) NOT NULL UNIQUE,
  uploaded_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT resident_document_subject_check
    CHECK ((admission_id IS NOT NULL) <> (resident_id IS NOT NULL)),
  CONSTRAINT resident_document_type_check
    CHECK (document_type IN ('profile_photo', 'identification', 'referral', 'medical', 'other')),
  CONSTRAINT resident_document_name_check CHECK (length(btrim(file_name)) BETWEEN 1 AND 255),
  CONSTRAINT resident_document_size_check CHECK (file_size_bytes BETWEEN 1 AND 10485760),
  CONSTRAINT resident_document_resource_type_check
    CHECK (cloudinary_resource_type IN ('image', 'raw')),
  CONSTRAINT resident_document_format_check
    CHECK (length(btrim(cloudinary_format)) BETWEEN 1 AND 20),
  CONSTRAINT resident_document_other_detail_check
    CHECK (
      document_type <> 'other'
      OR length(btrim(coalesce(other_detail, ''))) BETWEEN 2 AND 160
    )
);

CREATE INDEX resident_documents_resident_idx
  ON resident_documents (resident_id, uploaded_at DESC);

CREATE TABLE resident_face_enrollments (
  id UUID PRIMARY KEY,
  admission_id UUID REFERENCES admissions (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  resident_id UUID REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  descriptor_ciphertext BYTEA NOT NULL,
  descriptor_nonce BYTEA NOT NULL,
  descriptor_auth_tag BYTEA NOT NULL,
  model_version VARCHAR(80) NOT NULL,
  consent_version VARCHAR(40) NOT NULL,
  consent_recorded_at TIMESTAMPTZ NOT NULL,
  registered_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  CONSTRAINT face_enrollment_subject_check
    CHECK ((admission_id IS NOT NULL) <> (resident_id IS NOT NULL)),
  CONSTRAINT face_descriptor_size_check
    CHECK (octet_length(descriptor_ciphertext) = 512),
  CONSTRAINT face_descriptor_nonce_size_check
    CHECK (octet_length(descriptor_nonce) = 12),
  CONSTRAINT face_descriptor_tag_size_check
    CHECK (octet_length(descriptor_auth_tag) = 16)
);

CREATE UNIQUE INDEX face_enrollment_open_admission_idx
  ON resident_face_enrollments (admission_id)
  WHERE admission_id IS NOT NULL AND revoked_at IS NULL;

CREATE UNIQUE INDEX face_enrollment_open_resident_idx
  ON resident_face_enrollments (resident_id)
  WHERE resident_id IS NOT NULL AND revoked_at IS NULL;

CREATE TABLE resident_qr_credentials (
  id UUID PRIMARY KEY,
  resident_id UUID NOT NULL REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  token_hash BYTEA NOT NULL UNIQUE,
  issued_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX resident_qr_open_credential_idx
  ON resident_qr_credentials (resident_id)
  WHERE revoked_at IS NULL;

CREATE TABLE resident_outdoor_events (
  id UUID PRIMARY KEY,
  resident_id UUID NOT NULL REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  notes TEXT,
  CONSTRAINT resident_outdoor_event_type_check CHECK (event_type IN ('out', 'in'))
);

CREATE INDEX resident_outdoor_history_idx
  ON resident_outdoor_events (resident_id, occurred_at DESC);

CREATE TABLE resident_identification_failures (
  session_id UUID NOT NULL,
  method TEXT NOT NULL,
  failure_count SMALLINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, method),
  CONSTRAINT identification_method_check CHECK (method IN ('face', 'qr')),
  CONSTRAINT identification_failure_count_check CHECK (failure_count BETWEEN 0 AND 50)
);

CREATE TABLE resident_identification_candidates (
  session_id UUID NOT NULL,
  method TEXT NOT NULL,
  resident_id UUID NOT NULL REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  match_distance NUMERIC(6, 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, method, resident_id),
  CONSTRAINT identification_candidate_method_check CHECK (method IN ('face', 'qr', 'manual')),
  CONSTRAINT identification_candidate_distance_check
    CHECK (match_distance IS NULL OR match_distance BETWEEN 0 AND 2)
);

CREATE TABLE resident_identification_events (
  id UUID PRIMARY KEY,
  session_id UUID NOT NULL,
  method TEXT NOT NULL,
  resident_id UUID NOT NULL REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  confirmed_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  match_distance NUMERIC(6, 5),
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT identification_event_method_check CHECK (method IN ('face', 'qr', 'manual'))
);

CREATE INDEX resident_identification_event_history_idx
  ON resident_identification_events (resident_id, confirmed_at DESC);
