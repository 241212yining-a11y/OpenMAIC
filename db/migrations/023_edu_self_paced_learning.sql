-- Self-paced classroom controls and durable per-learner/per-scene learning records.
ALTER TABLE edu_live_classroom_sessions
  ADD COLUMN IF NOT EXISTS allow_forward_skip BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS allow_free_navigation BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS require_quiz_completion BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS edu_student_course_learning_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  course_id UUID NOT NULL,
  class_id UUID NOT NULL,
  student_membership_id UUID NOT NULL,
  stage_id TEXT NOT NULL,
  teacher_session_id UUID,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  total_duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (total_duration_seconds >= 0),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,course_id) REFERENCES edu_courses(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,class_id) REFERENCES edu_classes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,student_membership_id) REFERENCES edu_memberships(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,teacher_session_id) REFERENCES edu_live_classroom_sessions(organization_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS edu_student_course_learning_sessions_class_time_idx
  ON edu_student_course_learning_sessions(organization_id,class_id,course_id,started_at DESC);
CREATE INDEX IF NOT EXISTS edu_student_course_learning_sessions_student_idx
  ON edu_student_course_learning_sessions(organization_id,student_membership_id,course_id,started_at DESC);

CREATE TABLE IF NOT EXISTS edu_student_scene_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  learning_session_id UUID NOT NULL,
  course_id UUID NOT NULL,
  class_id UUID NOT NULL,
  student_membership_id UUID NOT NULL,
  stage_id TEXT NOT NULL,
  scene_id TEXT NOT NULL,
  scene_title TEXT NOT NULL DEFAULT '',
  first_entered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_entered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  total_duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (total_duration_seconds >= 0),
  visit_count INTEGER NOT NULL DEFAULT 1 CHECK (visit_count > 0),
  FOREIGN KEY (organization_id,learning_session_id)
    REFERENCES edu_student_course_learning_sessions(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,course_id) REFERENCES edu_courses(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,class_id) REFERENCES edu_classes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,student_membership_id) REFERENCES edu_memberships(organization_id,id) ON DELETE CASCADE,
  UNIQUE (organization_id,learning_session_id,scene_id)
);
CREATE INDEX IF NOT EXISTS edu_student_scene_progress_student_idx
  ON edu_student_scene_progress(organization_id,student_membership_id,course_id,stage_id);

COMMENT ON TABLE edu_student_course_learning_sessions IS
  'One student learning visit to an Edu course. Re-entering a course creates a new reviewable session.';
COMMENT ON TABLE edu_student_scene_progress IS
  'Per-scene first/last entry, visit count, accumulated foreground time and completion timestamp. Heartbeats are server-capped.';

ALTER TABLE edu_student_quiz_attempts
  ADD COLUMN IF NOT EXISTS learning_session_id UUID;
ALTER TABLE edu_student_quiz_attempts
  ADD CONSTRAINT edu_student_quiz_attempts_learning_session_fk
  FOREIGN KEY (organization_id,learning_session_id)
  REFERENCES edu_student_course_learning_sessions(organization_id,id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS edu_student_quiz_attempts_learning_session_idx
  ON edu_student_quiz_attempts(organization_id,learning_session_id,submitted_at DESC)
  WHERE learning_session_id IS NOT NULL;
