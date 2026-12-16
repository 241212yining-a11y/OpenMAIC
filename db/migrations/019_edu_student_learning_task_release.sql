-- Teacher-controlled release and student submission lifecycle for individual learning tasks.
-- Apply after migrations 001-018.
ALTER TABLE edu_student_learning_plans
  ADD COLUMN IF NOT EXISTS student_visible_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS published_by_membership_id UUID,
  ADD CONSTRAINT edu_student_learning_plans_publisher_fk
    FOREIGN KEY (organization_id,published_by_membership_id)
    REFERENCES edu_memberships(organization_id,id);

ALTER TABLE edu_student_learning_plan_items
  ADD COLUMN IF NOT EXISTS student_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS student_status TEXT NOT NULL DEFAULT 'planned'
    CHECK (student_status IN ('planned','in_progress','submitted')),
  ADD COLUMN IF NOT EXISTS student_response TEXT,
  ADD COLUMN IF NOT EXISTS student_submitted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS edu_student_learning_plans_released_idx
  ON edu_student_learning_plans(organization_id,student_membership_id,student_visible_at DESC)
  WHERE student_visible_at IS NOT NULL;

COMMENT ON COLUMN edu_student_learning_plans.student_visible_at IS
  'Explicit teacher release timestamp; student APIs must not expose plans before this is set.';
COMMENT ON COLUMN edu_student_learning_plan_items.student_response IS
  'Student self-reported response/reflection; not formal assessment evidence until teacher review.';
