-- Prevent duplicate evidence for the same normalized item/node in a learning record.
CREATE UNIQUE INDEX IF NOT EXISTS edu_learning_evidence_record_item_node_uidx
  ON edu_learning_evidence(learning_record_id,assessment_item_id,textbook_edition_id,knowledge_node_id,evidence_type)
  WHERE learning_record_id IS NOT NULL AND assessment_item_id IS NOT NULL;
