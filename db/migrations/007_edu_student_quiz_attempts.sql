-- Server-authoritative student quiz submissions for explicitly published Edu courses.
-- Student identity is always resolved from the verified request principal.
-- Apply after migrations 001-006.

CREATE TABLE IF NOT EXISTS edu_student_quiz_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  course_id UUID NOT NULL,
  class_id UUID NOT NULL,
  student_membership_id UUID NOT NULL,
  stage_id TEXT NOT NULL,
  scene_id TEXT NOT NULL,
  attempt_id UUID NOT NULL,
  answers JSONB NOT NULL,
  objective_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  objective_earned NUMERIC(10,2) NOT NULL DEFAULT 0,
  objective_total NUMERIC(10,2) NOT NULL DEFAULT 0,
  needs_teacher_review BOOLEAN NOT NULL DEFAULT false,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, course_id)
    REFERENCES edu_courses (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, class_id)
    REFERENCES edu_classes (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, student_membership_id)
    REFERENCES edu_memberships (organization_id, id) ON DELETE CASCADE,
  CHECK (jsonb_typeof(answers) = 'object'),
  CHECK (jsonb_typeof(objective_results) = 'array'),
  CHECK (objective_earned >= 0 AND objective_total >= 0 AND objective_earned <= objective_total),
  UNIQUE (organization_id, student_membership_id, stage_id, scene_id, attempt_id)
);

CREATE INDEX IF NOT EXISTS edu_student_quiz_attempts_student_time_idx
  ON edu_student_quiz_attempts (organization_id, student_membership_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS edu_student_quiz_attempts_course_class_time_idx
  ON edu_student_quiz_attempts (organization_id, course_id, class_id, submitted_at DESC);

COMMENT ON TABLE edu_student_quiz_attempts IS
  'Student quiz submissions. Student identity is resolved server-side; answer keys are never stored in this table or returned to learners.';
