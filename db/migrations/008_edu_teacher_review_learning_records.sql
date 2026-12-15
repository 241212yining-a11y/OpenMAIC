-- Teacher review and normalized student learning records.
-- Apply after migrations 001-007.

ALTER TABLE edu_student_quiz_attempts
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'reviewed', 'not_required')),
  ADD COLUMN IF NOT EXISTS short_answer_results JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS teacher_feedback TEXT,
  ADD COLUMN IF NOT EXISTS final_earned NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS final_total NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS reviewed_by_membership_id UUID,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD CONSTRAINT edu_student_quiz_attempts_review_actor_fk
    FOREIGN KEY (organization_id, reviewed_by_membership_id)
    REFERENCES edu_memberships (organization_id, id),
  ADD CONSTRAINT edu_student_quiz_attempts_final_score_check
    CHECK (
      (final_earned IS NULL AND final_total IS NULL)
      OR (final_earned >= 0 AND final_total >= 0 AND final_earned <= final_total)
    );

UPDATE edu_student_quiz_attempts
   SET review_status = CASE WHEN needs_teacher_review THEN 'pending' ELSE 'not_required' END,
       final_earned = CASE WHEN needs_teacher_review THEN NULL ELSE objective_earned END,
       final_total = CASE WHEN needs_teacher_review THEN NULL ELSE objective_total END
 WHERE final_earned IS NULL AND final_total IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS edu_student_quiz_attempts_tenant_id_uidx
  ON edu_student_quiz_attempts (organization_id, id);

CREATE TABLE IF NOT EXISTS edu_student_learning_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  course_id UUID NOT NULL,
  class_id UUID NOT NULL,
  student_membership_id UUID NOT NULL,
  quiz_attempt_id UUID NOT NULL UNIQUE,
  activity_type TEXT NOT NULL DEFAULT 'quiz'
    CHECK (activity_type IN ('quiz')),
  objective_earned NUMERIC(10,2) NOT NULL DEFAULT 0,
  objective_total NUMERIC(10,2) NOT NULL DEFAULT 0,
  final_earned NUMERIC(10,2),
  final_total NUMERIC(10,2),
  review_status TEXT NOT NULL
    CHECK (review_status IN ('pending', 'reviewed', 'not_required')),
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, quiz_attempt_id)
    REFERENCES edu_student_quiz_attempts (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, course_id)
    REFERENCES edu_courses (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, class_id)
    REFERENCES edu_classes (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, student_membership_id)
    REFERENCES edu_memberships (organization_id, id) ON DELETE CASCADE,
  CHECK (objective_earned >= 0 AND objective_total >= 0 AND objective_earned <= objective_total),
  CHECK (
    (final_earned IS NULL AND final_total IS NULL)
    OR (final_earned >= 0 AND final_total >= 0 AND final_earned <= final_total)
  )
);


INSERT INTO edu_student_learning_records
  (organization_id,course_id,class_id,student_membership_id,quiz_attempt_id,
   objective_earned,objective_total,final_earned,final_total,review_status,completed_at,updated_at)
SELECT organization_id,course_id,class_id,student_membership_id,id,
       objective_earned,objective_total,final_earned,final_total,review_status,submitted_at,now()
  FROM edu_student_quiz_attempts
ON CONFLICT (quiz_attempt_id) DO NOTHING;

CREATE INDEX IF NOT EXISTS edu_student_learning_records_class_time_idx
  ON edu_student_learning_records (organization_id, class_id, completed_at DESC);

CREATE INDEX IF NOT EXISTS edu_student_learning_records_student_time_idx
  ON edu_student_learning_records (organization_id, student_membership_id, completed_at DESC);

CREATE INDEX IF NOT EXISTS edu_student_learning_records_course_time_idx
  ON edu_student_learning_records (organization_id, course_id, completed_at DESC);

COMMENT ON TABLE edu_student_learning_records IS
  'Tenant-scoped learning progress. Final scores remain NULL while teacher review is pending.';
