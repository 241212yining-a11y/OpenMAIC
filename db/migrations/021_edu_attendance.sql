-- Teacher-managed attendance sessions and audited attendance marks.
-- Attendance is a classroom workflow record, not an automated presence detector.
CREATE TABLE IF NOT EXISTS edu_attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  class_id UUID NOT NULL,
  course_id UUID,
  title TEXT NOT NULL,
  session_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by_membership_id UUID NOT NULL,
  closed_by_membership_id UUID,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, class_id) REFERENCES edu_classes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, course_id) REFERENCES edu_courses(organization_id,id) ON DELETE SET NULL,
  FOREIGN KEY (organization_id, created_by_membership_id) REFERENCES edu_memberships(organization_id,id),
  FOREIGN KEY (organization_id, closed_by_membership_id) REFERENCES edu_memberships(organization_id,id)
);
CREATE INDEX IF NOT EXISTS edu_attendance_sessions_class_date_idx
  ON edu_attendance_sessions(organization_id,class_id,session_date DESC,created_at DESC);
CREATE TABLE IF NOT EXISTS edu_attendance_records (
  organization_id UUID NOT NULL,
  session_id UUID NOT NULL,
  class_id UUID NOT NULL,
  student_membership_id UUID NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present','late','absent','leave')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  marked_by_membership_id UUID NOT NULL,
  marked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id,student_membership_id),
  FOREIGN KEY (organization_id,session_id) REFERENCES edu_attendance_sessions(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,class_id) REFERENCES edu_classes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,student_membership_id) REFERENCES edu_memberships(organization_id,id),
  FOREIGN KEY (organization_id,marked_by_membership_id) REFERENCES edu_memberships(organization_id,id)
);
CREATE INDEX IF NOT EXISTS edu_attendance_records_class_student_idx
  ON edu_attendance_records(organization_id,class_id,student_membership_id,marked_at DESC);
COMMENT ON TABLE edu_attendance_records IS
  'Teacher-recorded attendance. A mark is an auditable teacher action, not an inferred device/location presence signal.';
