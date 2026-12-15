-- Link school course records to OpenMAIC's owner-scoped native classroom.
-- Apply after 001_edu_core.sql using the school's approved migration process.

ALTER TABLE edu_courses
  ADD COLUMN IF NOT EXISTS native_stage_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS edu_courses_org_native_stage_uidx
  ON edu_courses (organization_id, native_stage_id)
  WHERE native_stage_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS edu_courses_tenant_updated_idx
  ON edu_courses (organization_id, updated_at DESC);
