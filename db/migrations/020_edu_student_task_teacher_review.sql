-- Teacher review lifecycle for student-submitted individual learning tasks.
-- Apply after migrations 001-019.
ALTER TABLE edu_student_learning_plan_items
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'not_submitted'
    CHECK (review_status IN ('not_submitted','pending','returned','accepted','rejected')),
  ADD COLUMN IF NOT EXISTS teacher_feedback TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by_membership_id UUID,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD CONSTRAINT edu_learning_plan_item_reviewer_fk
    FOREIGN KEY (organization_id,reviewed_by_membership_id)
    REFERENCES edu_memberships(organization_id,id);

UPDATE edu_student_learning_plan_items SET review_status='pending' WHERE student_status='submitted' AND review_status='not_submitted';

CREATE INDEX IF NOT EXISTS edu_learning_plan_items_review_queue_idx
  ON edu_student_learning_plan_items(organization_id,review_status,student_submitted_at DESC)
  WHERE review_status IN ('pending','returned');

COMMENT ON COLUMN edu_student_learning_plan_items.review_status IS
  'Teacher workflow state only. Acceptance confirms task review/completion, not a scored knowledge-mastery result.';
COMMENT ON COLUMN edu_student_learning_plan_items.teacher_feedback IS
  'Teacher feedback visible to the assigned student; not a formal learning-evidence record.';
