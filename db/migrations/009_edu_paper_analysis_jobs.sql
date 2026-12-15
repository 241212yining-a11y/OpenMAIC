-- Tenant-scoped jobs and append-only event journal for external paper analysis.
-- Apply after migrations 001-008. Vendor payloads are never treated as final grades.

CREATE TABLE IF NOT EXISTS edu_paper_analysis_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  class_id UUID NOT NULL,
  course_id UUID NOT NULL,
  student_membership_id UUID NOT NULL,
  created_by_membership_id UUID NOT NULL,
  session_id TEXT NOT NULL,
  paper_id TEXT,
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'uploading', 'running', 'completed', 'failed', 'cancelled')),
  subject_id INTEGER,
  grade_group INTEGER CHECK (grade_group IS NULL OR grade_group IN (1, 2, 3)),
  grade_id INTEGER,
  knowledge_version_id TEXT,
  enable_step_grading BOOLEAN NOT NULL DEFAULT true,
  enable_analysis BOOLEAN NOT NULL DEFAULT true,
  vendor_result JSONB,
  failure_code TEXT,
  failure_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  FOREIGN KEY (organization_id, class_id)
    REFERENCES edu_classes (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, course_id)
    REFERENCES edu_courses (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, student_membership_id)
    REFERENCES edu_memberships (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, created_by_membership_id)
    REFERENCES edu_memberships (organization_id, id),
  UNIQUE (organization_id, id),
  UNIQUE (session_id)
);

CREATE INDEX IF NOT EXISTS edu_paper_analysis_jobs_class_status_idx
  ON edu_paper_analysis_jobs (organization_id, class_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS edu_paper_analysis_jobs_student_idx
  ON edu_paper_analysis_jobs (organization_id, student_membership_id, created_at DESC);

CREATE TABLE IF NOT EXISTS edu_paper_analysis_events (
  id BIGSERIAL PRIMARY KEY,
  organization_id UUID NOT NULL,
  job_id UUID NOT NULL,
  event_number INTEGER NOT NULL CHECK (event_number > 0),
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, job_id)
    REFERENCES edu_paper_analysis_jobs (organization_id, id) ON DELETE CASCADE,
  UNIQUE (job_id, event_number)
);

CREATE INDEX IF NOT EXISTS edu_paper_analysis_events_job_idx
  ON edu_paper_analysis_events (organization_id, job_id, event_number);

COMMENT ON TABLE edu_paper_analysis_jobs IS
  'School-private external paper-analysis jobs. Vendor results are provisional until teacher approval.';
COMMENT ON TABLE edu_paper_analysis_events IS
  'Tenant-scoped append-only SSE event journal for resumable teacher progress views.';
