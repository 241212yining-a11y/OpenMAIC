-- Catalog activation audit and one-primary-edition invariant.
WITH ranked_primary AS (
  SELECT organization_id,course_version_id,textbook_edition_id,
         row_number() OVER (PARTITION BY organization_id,course_version_id ORDER BY created_at,textbook_edition_id) AS position
    FROM edu_course_version_textbook_editions
   WHERE is_primary=true
)
UPDATE edu_course_version_textbook_editions p
   SET is_primary=false
  FROM ranked_primary r
 WHERE p.organization_id=r.organization_id
   AND p.course_version_id=r.course_version_id
   AND p.textbook_edition_id=r.textbook_edition_id
   AND r.position>1;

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
