ALTER TABLE edu_learning_evidence
 ADD COLUMN IF NOT EXISTS error_type_tag_id UUID REFERENCES edu_taxonomy_tags(id),
 ADD COLUMN IF NOT EXISTS error_type_review_status TEXT NOT NULL DEFAULT 'not_reviewed'
   CHECK(error_type_review_status IN ('not_reviewed','teacher_verified','rejected')),
 ADD COLUMN IF NOT EXISTS error_type_reviewed_by_membership_id UUID,
 ADD COLUMN IF NOT EXISTS error_type_reviewed_at TIMESTAMPTZ,
 ADD CONSTRAINT edu_learning_evidence_error_reviewer_fk
   FOREIGN KEY(organization_id,error_type_reviewed_by_membership_id) REFERENCES edu_memberships(organization_id,id),
 ADD CONSTRAINT edu_learning_evidence_error_tag_status_check CHECK(
   (error_type_review_status='teacher_verified' AND error_type_tag_id IS NOT NULL
    AND error_type_reviewed_by_membership_id IS NOT NULL AND error_type_reviewed_at IS NOT NULL)
   OR error_type_review_status IN ('not_reviewed','rejected'));
CREATE INDEX IF NOT EXISTS edu_learning_evidence_error_review_idx
 ON edu_learning_evidence(organization_id,class_id,student_membership_id,textbook_edition_id,error_type_review_status,occurred_at DESC);
COMMENT ON COLUMN edu_learning_evidence.error_type_tag_id IS
 'Response-level error type selected from the canonical error_type taxonomy and explicitly confirmed by a teacher; never inferred from question tags.';
