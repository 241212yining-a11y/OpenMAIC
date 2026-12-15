-- Bind normalized assessment items to immutable Edu course versions and native quiz questions.
ALTER TABLE edu_assessment_items
  ADD COLUMN IF NOT EXISTS course_id UUID,
  ADD COLUMN IF NOT EXISTS course_version_id UUID REFERENCES edu_course_versions(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS scene_id TEXT,
  ADD COLUMN IF NOT EXISTS question_id TEXT,
  ADD COLUMN IF NOT EXISTS stem_text TEXT,
  ADD COLUMN IF NOT EXISTS points NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD CONSTRAINT edu_assessment_items_course_fk
    FOREIGN KEY (organization_id,course_id)
    REFERENCES edu_courses(organization_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT edu_assessment_items_points_check
    CHECK (points IS NULL OR points >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS edu_assessment_items_course_question_uidx
  ON edu_assessment_items(organization_id,course_version_id,scene_id,question_id)
  WHERE course_version_id IS NOT NULL AND scene_id IS NOT NULL AND question_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS edu_assessment_items_course_idx
  ON edu_assessment_items(organization_id,course_id,created_at DESC);

CREATE INDEX IF NOT EXISTS edu_assessment_item_knowledge_verification_idx
  ON edu_assessment_item_knowledge(verification_status,item_id);
