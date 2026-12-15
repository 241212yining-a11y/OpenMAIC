-- Tenant-safe class/course association. Assignment is not publication or student access.
CREATE TABLE IF NOT EXISTS edu_class_courses (
  organization_id UUID NOT NULL REFERENCES edu_organizations(id) ON DELETE CASCADE,
  class_id UUID NOT NULL,
  course_id UUID NOT NULL,
  assigned_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, course_id),
  FOREIGN KEY (organization_id, class_id) REFERENCES edu_classes(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, course_id) REFERENCES edu_courses(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS edu_class_courses_tenant_course_idx
  ON edu_class_courses (organization_id, course_id, created_at DESC);
