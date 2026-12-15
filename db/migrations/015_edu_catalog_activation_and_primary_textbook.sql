-- Catalog activation audit and one-primary-edition invariant.
CREATE UNIQUE INDEX IF NOT EXISTS edu_course_version_one_primary_textbook_uidx
  ON edu_course_version_textbook_editions(organization_id,course_version_id)
  WHERE is_primary = true;

CREATE TABLE IF NOT EXISTS edu_catalog_edition_status_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  textbook_edition_id UUID NOT NULL REFERENCES edu_textbook_editions(id) ON DELETE CASCADE,
  previous_status TEXT NOT NULL CHECK (previous_status IN ('draft','active','retired')),
  new_status TEXT NOT NULL CHECK (new_status IN ('draft','active','retired')),
  changed_by TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason TEXT
);
CREATE INDEX IF NOT EXISTS edu_catalog_edition_status_audit_edition_idx
  ON edu_catalog_edition_status_audit(textbook_edition_id,changed_at DESC);
