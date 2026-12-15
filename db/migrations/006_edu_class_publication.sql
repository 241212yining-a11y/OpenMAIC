-- Explicit per-class publication gate for school-private courses.
-- A class/course assignment alone never grants student access.
-- Apply after migrations 001-005.

CREATE UNIQUE INDEX IF NOT EXISTS edu_class_courses_tenant_triple_uidx
  ON edu_class_courses (organization_id, class_id, course_id);

CREATE TABLE IF NOT EXISTS edu_class_course_publications (
  organization_id UUID NOT NULL,
  class_id UUID NOT NULL,
  course_id UUID NOT NULL,
  published_by_membership_id UUID NOT NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, course_id),
  FOREIGN KEY (organization_id, class_id, course_id)
    REFERENCES edu_class_courses (organization_id, class_id, course_id)
    ON DELETE CASCADE,
  FOREIGN KEY (organization_id, published_by_membership_id)
    REFERENCES edu_memberships (organization_id, id)
);

CREATE INDEX IF NOT EXISTS edu_class_course_publications_tenant_course_idx
  ON edu_class_course_publications (organization_id, course_id, published_at DESC);

COMMENT ON TABLE edu_class_course_publications IS
  'Explicit per-class student publication. An edu_class_courses assignment without a publication row is never student-accessible.';
