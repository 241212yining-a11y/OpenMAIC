-- Trusted school identity provenance for Edu memberships.
-- Existing rows are deliberately marked unverified; no student gains access
-- until a trusted school identity integration provisions/verifies the mapping.
ALTER TABLE edu_memberships
  ADD COLUMN IF NOT EXISTS identity_source TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS identity_issuer TEXT,
  ADD COLUMN IF NOT EXISTS identity_subject TEXT,
  ADD COLUMN IF NOT EXISTS identity_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS identity_synced_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'edu_memberships_identity_source_check'
       AND conrelid = 'edu_memberships'::regclass
  ) THEN
    ALTER TABLE edu_memberships
      ADD CONSTRAINT edu_memberships_identity_source_check
      CHECK (identity_source IN ('unverified', 'school_sso', 'school_sis'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'edu_memberships_trusted_identity_check'
       AND conrelid = 'edu_memberships'::regclass
  ) THEN
    ALTER TABLE edu_memberships
      ADD CONSTRAINT edu_memberships_trusted_identity_check
      CHECK (
        identity_source = 'unverified'
        OR (
          identity_issuer IS NOT NULL
          AND length(trim(identity_issuer)) > 0
          AND identity_subject IS NOT NULL
          AND length(trim(identity_subject)) > 0
          AND identity_verified_at IS NOT NULL
        )
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS edu_memberships_external_identity_uidx
  ON edu_memberships (organization_id, identity_issuer, identity_subject)
  WHERE identity_source IN ('school_sso', 'school_sis');

CREATE INDEX IF NOT EXISTS edu_memberships_trusted_student_idx
  ON edu_memberships (organization_id, upstream_user_id, status)
  WHERE role = 'student'
    AND identity_source IN ('school_sso', 'school_sis');

COMMENT ON COLUMN edu_memberships.upstream_user_id IS
  'Opaque stable subject issued by the configured verified OpenMAIC host identity method; never supplied as proof by the browser.';
COMMENT ON COLUMN edu_memberships.identity_source IS
  'Provisioning provenance. Student access requires school_sso or school_sis; existing/manual rows remain unverified.';
COMMENT ON COLUMN edu_memberships.identity_issuer IS
  'Canonical issuer identifier configured by the school identity integration.';
COMMENT ON COLUMN edu_memberships.identity_subject IS
  'Opaque subject from the trusted school identity system; never expose as a login credential.';
