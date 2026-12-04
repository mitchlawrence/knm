CREATE TABLE resident_case_changes (
  id UUID PRIMARY KEY,
  case_id UUID NOT NULL
    REFERENCES resident_cases (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  changed_by UUID NOT NULL
    REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  summary VARCHAR(250) NOT NULL,
  changed_fields TEXT[] NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT resident_case_changes_summary_check
    CHECK (length(btrim(summary)) BETWEEN 2 AND 250),
  CONSTRAINT resident_case_changes_fields_check
    CHECK (cardinality(changed_fields) > 0)
);

CREATE INDEX resident_case_changes_history_idx
  ON resident_case_changes (case_id, changed_at DESC);
