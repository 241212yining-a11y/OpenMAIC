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
        `SELECT id,subject_name,grade_name,edition_name,publisher_name,textbook_name,volume_name
           FROM edu_textbook_editions WHERE id=$1 AND status='active'`,[textbookEditionId]);
      if (!edition.rows[0]) return ownerApiError('TEXTBOOK_EDITION_NOT_FOUND',404,'教材版本不存在或尚未启用',headers);
      const result = await pool.query(
        `SELECT n.id,n.node_code AS "nodeCode",n.parent_node_id AS "parentNodeId",
                n.node_type AS "nodeType",n.name,n.description,n.sort_order AS "sortOrder",
                COUNT(e.id)::int AS "evidenceCount",
                COUNT(e.id) FILTER (WHERE e.is_correct IS NOT NULL)::int AS "answeredCount",
                ROUND(AVG(CASE WHEN e.is_correct THEN 1.0 WHEN e.is_correct IS FALSE THEN 0.0 ELSE NULL END)*100,1) AS "correctRate",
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
        [school.organization_id,classId,textbookEditionId]);
      const response=withOwnerResponseHeaders(apiSuccess({
        textbookEdition:edition.rows[0],
        nodes:result.rows,
        methodology:{
          officialEvidence:'teacher_verified only',
          provisionalEvidenceIncluded:false,
          correctRate:'按已验证的作答证据计算；没有作答证据时返回 null，不推断掌握程度。',
          coverage:'coveredStudents 表示有已验证证据的学生人数，不等同于全班掌握率。',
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
