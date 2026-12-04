ALTER TABLE rooms
  ADD COLUMN notes TEXT,
  ADD CONSTRAINT rooms_notes_check
    CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 2 AND 2000);

ALTER TABLE room_assignments
  ADD COLUMN release_reason VARCHAR(200),
  ADD CONSTRAINT room_assignment_release_reason_check
    CHECK (
      release_reason IS NULL
      OR length(btrim(release_reason)) BETWEEN 2 AND 200
    );

CREATE INDEX room_assignments_current_room_idx
  ON room_assignments (room_id, assigned_at)
  WHERE released_at IS NULL;
