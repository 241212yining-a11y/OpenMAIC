-- Unified Chinese textbook-aligned knowledge graph and assessment taxonomy.
-- Catalog data is imported from licensed/authorized textbook and curriculum datasets;
-- this migration intentionally creates no fabricated textbook editions or knowledge nodes.

CREATE TABLE IF NOT EXISTS edu_curriculum_standards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT 'CN',
  source_name TEXT,
  source_version TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS edu_textbook_editions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  curriculum_standard_id UUID REFERENCES edu_curriculum_standards(id),
  subject_code TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  grade_code TEXT NOT NULL,
  grade_name TEXT NOT NULL,
  edition_code TEXT NOT NULL,
  edition_name TEXT NOT NULL,
  publisher_code TEXT NOT NULL,
  publisher_name TEXT NOT NULL,
  textbook_name TEXT NOT NULL,
  volume_code TEXT NOT NULL DEFAULT '',
  volume_name TEXT NOT NULL DEFAULT '',
  academic_stage TEXT NOT NULL CHECK (academic_stage IN ('primary','junior_secondary','senior_secondary')),
  source_version TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subject_code,grade_code,edition_code,publisher_code,textbook_name,volume_code)
);

CREATE TABLE IF NOT EXISTS edu_knowledge_nodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  textbook_edition_id UUID NOT NULL REFERENCES edu_textbook_editions(id) ON DELETE CASCADE,
  node_code TEXT NOT NULL,
  parent_node_id UUID,
  node_type TEXT NOT NULL CHECK (node_type IN ('unit','chapter','section','knowledge_point','skill','competency')),
  name TEXT NOT NULL,
  description TEXT,
  learning_objectives JSONB NOT NULL DEFAULT '[]'::jsonb,
  difficulty_level SMALLINT CHECK (difficulty_level BETWEEN 1 AND 5),
  sort_order INTEGER NOT NULL DEFAULT 0,
  source_reference TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (textbook_edition_id,node_code),
  UNIQUE (textbook_edition_id,id),
  FOREIGN KEY (textbook_edition_id,parent_node_id)
    REFERENCES edu_knowledge_nodes(textbook_edition_id,id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (jsonb_typeof(learning_objectives)='array')
);

CREATE INDEX IF NOT EXISTS edu_knowledge_nodes_parent_idx
  ON edu_knowledge_nodes(textbook_edition_id,parent_node_id,sort_order);

CREATE TABLE IF NOT EXISTS edu_knowledge_node_relations (
  textbook_edition_id UUID NOT NULL REFERENCES edu_textbook_editions(id) ON DELETE CASCADE,
  from_node_id UUID NOT NULL,
  to_node_id UUID NOT NULL,
  relation_type TEXT NOT NULL CHECK (relation_type IN ('prerequisite','related','extends','contains')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (textbook_edition_id,from_node_id,to_node_id,relation_type),
  FOREIGN KEY (textbook_edition_id,from_node_id)
    REFERENCES edu_knowledge_nodes(textbook_edition_id,id) ON DELETE CASCADE,
  FOREIGN KEY (textbook_edition_id,to_node_id)
    REFERENCES edu_knowledge_nodes(textbook_edition_id,id) ON DELETE CASCADE,
  CHECK (from_node_id <> to_node_id)
);

-- A course version is pinned to one textbook edition so its analytics remain reproducible.
CREATE TABLE IF NOT EXISTS edu_course_version_textbook_editions (
  organization_id UUID NOT NULL,
  course_version_id UUID NOT NULL REFERENCES edu_course_versions(id) ON DELETE CASCADE,
  textbook_edition_id UUID NOT NULL REFERENCES edu_textbook_editions(id),
  is_primary BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,course_version_id,textbook_edition_id)
);

-- Canonical tag dictionary: all question/course/assessment labels resolve to these IDs.
CREATE TABLE IF NOT EXISTS edu_taxonomy_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tag_code TEXT NOT NULL UNIQUE,
  tag_type TEXT NOT NULL CHECK (tag_type IN (
    'knowledge_point','question_type','ability','difficulty','cognitive_level',
    'error_type','teaching_activity','assessment_method'
  )),
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS edu_knowledge_node_tags (
  textbook_edition_id UUID NOT NULL,
  knowledge_node_id UUID NOT NULL,
  tag_id UUID NOT NULL REFERENCES edu_taxonomy_tags(id),
  PRIMARY KEY (textbook_edition_id,knowledge_node_id,tag_id),
  FOREIGN KEY (textbook_edition_id,knowledge_node_id)
    REFERENCES edu_knowledge_nodes(textbook_edition_id,id) ON DELETE CASCADE
);

-- Every question/item is versioned and has a canonical source and taxonomy mapping.
CREATE TABLE IF NOT EXISTS edu_assessment_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID,
  item_code TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('teacher_authored','textbook','vendor_import','ai_draft')),
  source_reference TEXT,
  stem_fingerprint TEXT,
  question_type_tag_id UUID REFERENCES edu_taxonomy_tags(id),
  textbook_edition_id UUID REFERENCES edu_textbook_editions(id),
  created_by_membership_id UUID,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','teacher_verified','retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id,item_code),
  FOREIGN KEY (organization_id,created_by_membership_id)
    REFERENCES edu_memberships(organization_id,id)
);

CREATE TABLE IF NOT EXISTS edu_assessment_item_knowledge (
  item_id UUID NOT NULL REFERENCES edu_assessment_items(id) ON DELETE CASCADE,
  textbook_edition_id UUID NOT NULL,
  knowledge_node_id UUID NOT NULL,
  weight NUMERIC(6,5) NOT NULL DEFAULT 1 CHECK (weight > 0 AND weight <= 1),
  mapping_source TEXT NOT NULL CHECK (mapping_source IN ('teacher_verified','vendor_suggested','ai_suggested','imported')),
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected')),
  verified_by_membership_id UUID,
  verified_at TIMESTAMPTZ,
  PRIMARY KEY (item_id,textbook_edition_id,knowledge_node_id),
  FOREIGN KEY (textbook_edition_id,knowledge_node_id)
    REFERENCES edu_knowledge_nodes(textbook_edition_id,id),
  FOREIGN KEY (verified_by_membership_id)
    REFERENCES edu_memberships(id)
);

CREATE TABLE IF NOT EXISTS edu_assessment_item_tags (
  item_id UUID NOT NULL REFERENCES edu_assessment_items(id) ON DELETE CASCADE,
  tag_id UUID NOT NULL REFERENCES edu_taxonomy_tags(id),
  mapping_source TEXT NOT NULL CHECK (mapping_source IN ('teacher_verified','vendor_suggested','ai_suggested','imported')),
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected')),
  PRIMARY KEY (item_id,tag_id)
);

-- Evidence is append-only and never treats unverified AI/vendor labels as official knowledge mastery.
CREATE TABLE IF NOT EXISTS edu_learning_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  class_id UUID NOT NULL,
  course_id UUID NOT NULL,
  student_membership_id UUID NOT NULL,
  learning_record_id UUID REFERENCES edu_student_learning_records(id) ON DELETE SET NULL,
  assessment_item_id UUID REFERENCES edu_assessment_items(id) ON DELETE SET NULL,
  textbook_edition_id UUID NOT NULL REFERENCES edu_textbook_editions(id),
  knowledge_node_id UUID NOT NULL,
  evidence_type TEXT NOT NULL CHECK (evidence_type IN ('quiz_response','paper_analysis','teacher_observation','classroom_interaction')),
  earned_score NUMERIC(10,2),
  total_score NUMERIC(10,2),
  is_correct BOOLEAN,
  confidence NUMERIC(5,4) CHECK (confidence BETWEEN 0 AND 1),
  evidence_status TEXT NOT NULL DEFAULT 'provisional' CHECK (evidence_status IN ('provisional','teacher_verified','rejected')),
  source_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,class_id) REFERENCES edu_classes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,course_id) REFERENCES edu_courses(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,student_membership_id) REFERENCES edu_memberships(organization_id,id) ON DELETE CASCADE,
  CHECK ((earned_score IS NULL AND total_score IS NULL) OR
         (earned_score >= 0 AND total_score > 0 AND earned_score <= total_score))
);

CREATE INDEX IF NOT EXISTS edu_learning_evidence_student_node_idx
  ON edu_learning_evidence(organization_id,class_id,student_membership_id,textbook_edition_id,knowledge_node_id,occurred_at DESC);
CREATE INDEX IF NOT EXISTS edu_learning_evidence_class_node_idx
  ON edu_learning_evidence(organization_id,class_id,textbook_edition_id,knowledge_node_id,occurred_at DESC);

COMMENT ON TABLE edu_knowledge_nodes IS
  'Textbook-edition-specific knowledge graph. Nodes must come from authorized curriculum/textbook data imports.';
COMMENT ON TABLE edu_taxonomy_tags IS
  'Canonical shared tag dictionary for assessment items and learning analytics.';
COMMENT ON TABLE edu_learning_evidence IS
  'Evidence-level knowledge mastery inputs; provisional vendor/AI labels are excluded from official mastery.';
