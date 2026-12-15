-- Private image assets for school paper-analysis jobs.
-- Apply after migration 009. Files live outside the public web root.
CREATE TABLE IF NOT EXISTS edu_paper_analysis_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  job_id UUID NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size BIGINT NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
  vendor_image_id TEXT NOT NULL,
  vendor_registered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, job_id)
    REFERENCES edu_paper_analysis_jobs (organization_id, id) ON DELETE CASCADE,
  UNIQUE (job_id, vendor_image_id)
);
CREATE INDEX IF NOT EXISTS edu_paper_analysis_images_job_idx
  ON edu_paper_analysis_images (organization_id, job_id, created_at);
