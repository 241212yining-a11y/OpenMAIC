-- Teacher-controlled live classroom lifecycle, scoped to one school class and assigned course.
CREATE TABLE IF NOT EXISTS edu_live_classroom_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  class_id UUID NOT NULL,
  course_id UUID NOT NULL,
  native_stage_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','paused','ended')),
  created_by_membership_id UUID NOT NULL,
  started_by_membership_id UUID,
  ended_by_membership_id UUID,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, class_id) REFERENCES edu_classes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, course_id) REFERENCES edu_courses(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, created_by_membership_id) REFERENCES edu_memberships(organization_id,id),
  FOREIGN KEY (organization_id, started_by_membership_id) REFERENCES edu_memberships(organization_id,id),
  FOREIGN KEY (organization_id, ended_by_membership_id) REFERENCES edu_memberships(organization_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS edu_live_classroom_one_active_course_idx
  ON edu_live_classroom_sessions(organization_id,class_id,course_id)
  WHERE status IN ('live','paused');
CREATE INDEX IF NOT EXISTS edu_live_classroom_class_recent_idx
  ON edu_live_classroom_sessions(organization_id,class_id,created_at DESC);
COMMENT ON TABLE edu_live_classroom_sessions IS
  'Teacher-controlled classroom lifecycle. Student access is resolved from trusted identity, active class membership and explicit course publication.';

CREATE TABLE IF NOT EXISTS edu_live_classroom_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  class_id UUID NOT NULL,
  session_id UUID NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('created','started','paused','resumed','ended')),
  actor_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,session_id) REFERENCES edu_live_classroom_sessions(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,class_id) REFERENCES edu_classes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,actor_membership_id) REFERENCES edu_memberships(organization_id,id)
);
CREATE INDEX IF NOT EXISTS edu_live_classroom_events_session_idx
  ON edu_live_classroom_events(organization_id,session_id,created_at);
COMMENT ON TABLE edu_live_classroom_events IS
  'Append-only teacher/admin audit events for live classroom lifecycle transitions.';
