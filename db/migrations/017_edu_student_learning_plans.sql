-- Teacher-controlled individual learning plans and evidence-backed review tasks.
-- Apply after migrations 001-016.
CREATE TABLE IF NOT EXISTS edu_student_learning_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  class_id UUID NOT NULL,
  course_id UUID NOT NULL,
  student_membership_id UUID NOT NULL,
  textbook_edition_id UUID NOT NULL REFERENCES edu_textbook_editions(id),
  title TEXT NOT NULL,
  teacher_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','completed','cancelled')),
  created_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,class_id)
    REFERENCES edu_classes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,course_id)
    REFERENCES edu_courses(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,student_membership_id)
    REFERENCES edu_memberships(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,created_by_membership_id)
    REFERENCES edu_memberships(organization_id,id),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,id,textbook_edition_id)
);

CREATE TABLE IF NOT EXISTS edu_student_learning_plan_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  plan_id UUID NOT NULL,
  textbook_edition_id UUID NOT NULL,
  knowledge_node_id UUID NOT NULL,
  sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
  activity_type TEXT NOT NULL
    CHECK (activity_type IN ('prerequisite_diagnostic','targeted_review','practice','teacher_observation')),
  planned_for DATE,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','completed','skipped')),
  teacher_note TEXT NOT NULL DEFAULT '',
  completion_note TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,plan_id,textbook_edition_id)
    REFERENCES edu_student_learning_plans(organization_id,id,textbook_edition_id) ON DELETE CASCADE,
  FOREIGN KEY (textbook_edition_id,knowledge_node_id)
    REFERENCES edu_knowledge_nodes(textbook_edition_id,id),
  UNIQUE (plan_id,sequence_number),
  UNIQUE (plan_id,knowledge_node_id)
);

CREATE INDEX IF NOT EXISTS edu_student_learning_plans_student_idx
  ON edu_student_learning_plans(organization_id,class_id,student_membership_id,created_at DESC);
CREATE INDEX IF NOT EXISTS edu_student_learning_plan_items_due_idx
  ON edu_student_learning_plan_items(organization_id,planned_for,status);

COMMENT ON TABLE edu_student_learning_plans IS
  'Teacher-approved individualized learning plans; AI suggestions never create plans automatically.';
COMMENT ON TABLE edu_student_learning_plan_items IS
  'Ordered teacher-assigned learning activities linked to textbook-version knowledge nodes.';
