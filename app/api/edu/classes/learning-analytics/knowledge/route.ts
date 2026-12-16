import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

declare global { var __openmaicEduPool: Pool | undefined; }
function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
  return globalThis.__openmaicEduPool;
}
type School = { id: string; organization_id: string; role: 'teacher' | 'school_admin' };
async function schoolFor(principal: OwnerPrincipal): Promise<School | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const r = await getPool().query<School>(
    `SELECT m.id,m.organization_id,m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`, [principal.ownerId]);
  return r.rows.length === 1 ? r.rows[0] : null;
}
const querySchema = z.object({ classId: z.string().uuid(), textbookEditionId: z.string().uuid() });

export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return ownerApiError('INVALID_QUERY',400,'班级和教材版本参数无效',new Headers());
  const { classId,textbookEditionId } = parsed.data;
  return withRequestOwner(request, async (principal,headers) => {
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const pool = getPool();
      const access = await pool.query(
        `SELECT c.id FROM edu_classes c
          WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active'
            AND ($3::text='school_admin' OR EXISTS (
              SELECT 1 FROM edu_class_members cm WHERE cm.organization_id=c.organization_id
                AND cm.class_id=c.id AND cm.membership_id=$4 AND cm.member_type='teacher'))
          LIMIT 1`,[school.organization_id,classId,school.role,school.id]);
      if (!access.rows[0]) return ownerNotFound(headers);
      const edition = await pool.query(
        `SELECT e.id,e.subject_name,e.grade_name,e.edition_name,e.publisher_name,e.textbook_name,e.volume_name
           FROM edu_textbook_editions e
          WHERE e.id=$1 AND e.status='active'
            AND EXISTS (
              SELECT 1 FROM edu_class_courses cc
              JOIN edu_class_course_publications pub
                ON pub.organization_id=cc.organization_id AND pub.class_id=cc.class_id AND pub.course_id=cc.course_id
              JOIN edu_courses c ON c.organization_id=cc.organization_id AND c.id=cc.course_id
              JOIN LATERAL (
                SELECT v.id FROM edu_course_versions v
                 WHERE v.organization_id=c.organization_id AND v.course_id=c.id
                 ORDER BY v.version_number DESC LIMIT 1
              ) latest ON true
              JOIN edu_course_version_textbook_editions b
                ON b.organization_id=cc.organization_id AND b.course_version_id=latest.id
               AND b.textbook_edition_id=e.id
              WHERE cc.organization_id=$2 AND cc.class_id=$3
            )`,[textbookEditionId,school.organization_id,classId]);
      if (!edition.rows[0]) return ownerApiError('TEXTBOOK_EDITION_NOT_FOUND',404,'教材版本不存在或尚未启用',headers);
      const [result,relations,summary] = await Promise.all([
        pool.query(
          `SELECT n.id,n.node_code AS "nodeCode",n.parent_node_id AS "parentNodeId",
                  n.node_type AS "nodeType",n.name,n.description,n.sort_order AS "sortOrder",
                  COUNT(e.id)::int AS "verifiedEvidenceCount",
                  COUNT(e.id) FILTER (WHERE e.is_correct IS NOT NULL)::int AS "answeredCount",
                  ROUND(AVG(CASE WHEN e.is_correct IS TRUE THEN 1.0
                                 WHEN e.is_correct IS FALSE THEN 0.0
                                 ELSE NULL END)*100,1) AS "correctRate",
                  COUNT(e.id) FILTER (WHERE e.earned_score IS NOT NULL AND e.total_score>0)::int AS "scoredEvidenceCount",
                  ROUND(AVG(e.earned_score / NULLIF(e.total_score,0))
                    FILTER (WHERE e.earned_score IS NOT NULL AND e.total_score>0)*100,1) AS "averageScoreRate",
                  COUNT(DISTINCT e.student_membership_id)::int AS "coveredStudents",
                  (SELECT COUNT(*)::int FROM edu_learning_evidence pe
                    WHERE pe.organization_id=$1 AND pe.class_id=$2
                      AND pe.textbook_edition_id=n.textbook_edition_id
                      AND pe.knowledge_node_id=n.id AND pe.evidence_status='provisional') AS "provisionalEvidenceCount"
             FROM edu_knowledge_nodes n
             LEFT JOIN edu_learning_evidence e
               ON e.textbook_edition_id=n.textbook_edition_id AND e.knowledge_node_id=n.id
              AND e.organization_id=$1 AND e.class_id=$2
              AND e.evidence_status='teacher_verified'
            WHERE n.textbook_edition_id=$3 AND n.status='active'
            GROUP BY n.id
            ORDER BY n.sort_order,n.node_code`,
          [school.organization_id,classId,textbookEditionId]),
        pool.query(
          `SELECT r.from_node_id AS "fromNodeId",r.to_node_id AS "toNodeId",
                  r.relation_type AS "relationType",
                  fn.node_code AS "fromNodeCode",fn.name AS "fromNodeName",
                  tn.node_code AS "toNodeCode",tn.name AS "toNodeName"
             FROM edu_knowledge_node_relations r
             JOIN edu_knowledge_nodes fn ON fn.id=r.from_node_id
             JOIN edu_knowledge_nodes tn ON tn.id=r.to_node_id
            WHERE r.textbook_edition_id=$1
            ORDER BY r.relation_type,fn.sort_order,tn.sort_order`,
          [textbookEditionId]),
        pool.query(
          `SELECT
              (SELECT COUNT(*)::int FROM edu_class_members cm
                WHERE cm.organization_id=$1 AND cm.class_id=$2 AND cm.member_type='student') AS "activeStudentCount",
              COUNT(DISTINCT e.student_membership_id)::int AS "studentsWithVerifiedEvidence",
              ROUND(COUNT(DISTINCT e.student_membership_id)::numeric /
                NULLIF((SELECT COUNT(*) FROM edu_class_members cm
                  WHERE cm.organization_id=$1 AND cm.class_id=$2 AND cm.member_type='student'),0)*100,1)
                AS "studentEvidenceCoveragePercent",
              COUNT(e.id)::int AS "verifiedEvidenceCount",
              COUNT(e.id) FILTER (WHERE e.is_correct IS NOT NULL)::int AS "answeredEvidenceCount",
              COUNT(DISTINCT e.knowledge_node_id)::int AS "nodesWithVerifiedEvidence",
              (SELECT COUNT(*)::int FROM edu_knowledge_nodes n
                WHERE n.textbook_edition_id=$3 AND n.status='active') AS "activeNodeCount"
             FROM edu_learning_evidence e
            WHERE e.organization_id=$1 AND e.class_id=$2
              AND e.textbook_edition_id=$3 AND e.evidence_status='teacher_verified'`,
          [school.organization_id,classId,textbookEditionId]),
      ]);
      const response=withOwnerResponseHeaders(apiSuccess({
        textbookEdition:edition.rows[0],
        nodes:result.rows,
        relations:relations.rows,
        summary:summary.rows[0],
        methodology:{
          officialEvidence:'teacher_verified only',
          provisionalEvidenceIncluded:false,
          correctRate:'只按 is_correct 非空的教师确认作答证据计算；没有有效作答分母时返回 null。',
          scoreRate:'只按有正分值分母的教师确认得分证据计算；未作答、待评阅和零分值题目不计入分母。',
          coverage:'coveredStudents 与 studentsWithVerifiedEvidence 表示有教师确认学习证据的学生数；coveragePercent 只是证据覆盖率，不是掌握率。',
          mastery:'本接口不输出推断性掌握率；样本量和证据覆盖不足时不得作掌握结论。',
          relations:'prerequisite 表示 fromNode 是 toNode 的前置知识；related/extends/contains 保留为独立关系类型。',
        },
      }),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch(error) {
      console.error('[edu] knowledge analytics failed',error);
      return ownerApiError('EDU_KNOWLEDGE_ANALYTICS_UNAVAILABLE',503,'知识图谱学情分析暂不可用，请确认迁移 011 已执行',headers);
    }
  });
}
