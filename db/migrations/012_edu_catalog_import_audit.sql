-- Auditable, idempotent import history for the shared curriculum catalog.
-- Catalog writes are restricted to explicitly configured platform administrators.
CREATE TABLE IF NOT EXISTS edu_catalog_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiated_by TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_version TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed','failed')),
  standards_count INTEGER NOT NULL DEFAULT 0 CHECK (standards_count >= 0),
  editions_count INTEGER NOT NULL DEFAULT 0 CHECK (editions_count >= 0),
  nodes_count INTEGER NOT NULL DEFAULT 0 CHECK (nodes_count >= 0),
  tags_count INTEGER NOT NULL DEFAULT 0 CHECK (tags_count >= 0),
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (payload_sha256)
);
CREATE INDEX IF NOT EXISTS edu_catalog_import_batches_created_idx
  ON edu_catalog_import_batches(created_at DESC);
