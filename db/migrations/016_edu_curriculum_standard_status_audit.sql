CREATE TABLE IF NOT EXISTS edu_curriculum_standard_status_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_standard_id UUID NOT NULL REFERENCES edu_curriculum_standards(id) ON DELETE CASCADE,
  previous_status TEXT NOT NULL CHECK (previous_status IN ('draft','active','retired')),
  new_status TEXT NOT NULL CHECK (new_status IN ('draft','active','retired')),
  changed_by TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason TEXT
);
CREATE INDEX IF NOT EXISTS edu_curriculum_standard_status_audit_standard_idx
  ON edu_curriculum_standard_status_audit(curriculum_standard_id,changed_at DESC);
