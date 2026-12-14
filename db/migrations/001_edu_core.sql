-- OpenMAIC Edu domain schema.
-- Additive migration; does not alter existing OpenMAIC persistence tables.
-- Apply only through the deployment's approved PostgreSQL migration process.

CREATE TABLE IF NOT EXISTS edu_organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS edu_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES edu_organizations(id) ON DELETE CASCADE,
  upstream_user_id TEXT NOT NULL,
  display_name TEXT,
  role TEXT NOT NULL CHECK (role IN ('school_admin', 'teacher', 'student')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, upstream_user_id)
);

CREATE INDEX IF NOT EXISTS edu_memberships_user_idx
  ON edu_memberships (upstream_user_id, status);

CREATE TABLE IF NOT EXISTS edu_classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES edu_organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  grade_label TEXT,
  academic_year TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name, academic_year)
);

CREATE TABLE IF NOT EXISTS edu_class_members (
  organization_id UUID NOT NULL REFERENCES edu_organizations(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES edu_classes(id) ON DELETE CASCADE,
  membership_id UUID NOT NULL REFERENCES edu_memberships(id) ON DELETE CASCADE,
  member_type TEXT NOT NULL CHECK (member_type IN ('teacher', 'student')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, membership_id)
);

CREATE INDEX IF NOT EXISTS edu_class_members_tenant_idx
  ON edu_class_members (organization_id, class_id);

CREATE TABLE IF NOT EXISTS edu_courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES edu_organizations(id) ON DELETE CASCADE,
  owner_membership_id UUID NOT NULL REFERENCES edu_memberships(id),
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  grade_label TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 45
    CHECK (duration_minutes BETWEEN 5 AND 240),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'review', 'published', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS edu_courses_tenant_owner_idx
  ON edu_courses (organization_id, owner_membership_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS edu_course_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES edu_organizations(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES edu_courses(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  outline JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_material_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_id, version_number)
);

CREATE INDEX IF NOT EXISTS edu_course_versions_tenant_course_idx
  ON edu_course_versions (organization_id, course_id, version_number DESC);

-- RLS is deliberately not enabled in this foundation migration. Enable it only
-- after trusted tenant context is set transaction-locally for web requests,
-- background jobs and administrative operations. Until then, every repository
-- query must explicitly filter by the authenticated organization_id.
