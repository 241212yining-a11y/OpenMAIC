import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

export const runtime='nodejs';
export const dynamic='force-dynamic';
declare global { var __openmaicEduPool: Pool | undefined; }
function getPool(){
  const connectionString=process.env.DATABASE_URL?.trim();
  if(!connectionString)throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool??=new Pool({connectionString,max:5,idleTimeoutMillis:30000,connectionTimeoutMillis:5000,ssl:process.env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:undefined});
  return globalThis.__openmaicEduPool;
}
type School={id:string;organization_id:string;role:'teacher'|'school_admin'};
async function schoolFor(principal:OwnerPrincipal):Promise<School|null>{
  if(principal.kind!=='user'||principal.assurance!=='verified')return null;
  const r=await getPool().query<School>(
    "SELECT m.id,m.organization_id,m.role FROM edu_memberships m JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active' WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin') ORDER BY m.created_at LIMIT 2",
    [principal.ownerId]);
  return r.rows.length===1?r.rows[0]:null;
}
const querySchema=z.object({classId:z.string().uuid(),textbookEditionId:z.string().uuid(),studentMembershipId:z.string().uuid()});
export async function GET(request:Request){
  const parsed=querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if(!parsed.success)return ownerApiError('INVALID_QUERY',400,'班级、教材版本或学生参数无效',new Headers());
  const {classId,textbookEditionId,studentMembershipId}=parsed.data;
  return withRequestOwner(request,async(principal,headers)=>{
    try{
      const school=await schoolFor(principal);
      if(!school)return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      const pool=getPool();
      const access=await pool.query(
        "SELECT 1 FROM edu_classes c WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active' AND ($3::text='school_admin' OR EXISTS(SELECT 1 FROM edu_class_members t WHERE t.organization_id=c.organization_id AND t.class_id=c.id AND t.membership_id=$4 AND t.member_type='teacher'))",
        [school.organization_id,classId,school.role,school.id]);
      if(!access.rows[0])return ownerNotFound(headers);
      const student=await pool.query(
        "SELECT m.id,m.display_name AS \"studentName\" FROM edu_class_members cm JOIN edu_memberships m ON m.organization_id=cm.organization_id AND m.id=cm.membership_id WHERE cm.organization_id=$1 AND cm.class_id=$2 AND cm.membership_id=$3 AND cm.member_type='student' AND m.role='student' AND m.status='active' AND m.identity_source IN ('school_sso','school_sis','school_managed') AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL AND m.identity_verified_at IS NOT NULL LIMIT 1",
        [school.organization_id,classId,studentMembershipId]);
      if(!student.rows[0])return ownerNotFound(headers);
      const edition=await pool.query(
        "SELECT e.id FROM edu_textbook_editions e WHERE e.id=$1 AND e.status='active' AND EXISTS(SELECT 1 FROM edu_class_courses cc JOIN edu_class_course_publications pub ON pub.organization_id=cc.organization_id AND pub.class_id=cc.class_id AND pub.course_id=cc.course_id JOIN edu_courses c ON c.organization_id=cc.organization_id AND c.id=cc.course_id JOIN LATERAL(SELECT v.id FROM edu_course_versions v WHERE v.organization_id=c.organization_id AND v.course_id=c.id ORDER BY v.version_number DESC LIMIT 1) latest ON true JOIN edu_course_version_textbook_editions b ON b.organization_id=cc.organization_id AND b.course_version_id=latest.id AND b.textbook_edition_id=e.id WHERE cc.organization_id=$2 AND cc.class_id=$3)",
        [textbookEditionId,school.organization_id,classId]);
      if(!edition.rows[0])return ownerNotFound(headers);
      const [timeline,trends,summary]=await Promise.all([
        pool.query(
          "SELECT * FROM (SELECT 'course_session'::text AS \"eventType\",s.id::text AS \"eventId\",COALESCE(s.completed_at,s.last_activity_at,s.started_at) AS \"occurredAt\",c.title AS \"title\",CASE WHEN s.status='completed' THEN '课程学习已完成（开始时间：'||to_char(s.started_at,'YYYY-MM-DD HH24:MI')||'）' ELSE '课程学习进行中（开始时间：'||to_char(s.started_at,'YYYY-MM-DD HH24:MI')||'）' END AS \"detail\",NULL::numeric AS \"scoreRate\",NULL::boolean AS \"isCorrect\",NULL::text AS \"nodeCode\",NULL::text AS \"nodeName\",s.status AS \"status\" FROM edu_student_course_learning_sessions s JOIN edu_courses c ON c.organization_id=s.organization_id AND c.id=s.course_id WHERE s.organization_id=$1 AND s.class_id=$2 AND s.student_membership_id=$3 UNION ALL SELECT 'verified_evidence'::text,e.id::text,e.occurred_at,n.name,CASE WHEN e.is_correct IS TRUE THEN '教师确认：正确' WHEN e.is_correct IS FALSE THEN '教师确认：错误' WHEN e.earned_score IS NOT NULL AND e.total_score>0 THEN '教师确认评分' ELSE '教师确认学习证据' END,CASE WHEN e.earned_score IS NOT NULL AND e.total_score>0 THEN ROUND(e.earned_score/NULLIF(e.total_score,0)*100,1) ELSE NULL END,e.is_correct,n.node_code,n.name,'teacher_verified' FROM edu_learning_evidence e JOIN edu_knowledge_nodes n ON n.textbook_edition_id=e.textbook_edition_id AND n.id=e.knowledge_node_id WHERE e.organization_id=$1 AND e.class_id=$2 AND e.student_membership_id=$3 AND e.textbook_edition_id=$4 AND e.evidence_status='teacher_verified') events ORDER BY \"occurredAt\" DESC LIMIT 150",
          [school.organization_id,classId,studentMembershipId,textbookEditionId]),
        pool.query(
          "WITH ranked AS (SELECT e.knowledge_node_id,e.occurred_at,e.is_correct,e.earned_score,e.total_score,ROW_NUMBER() OVER(PARTITION BY e.knowledge_node_id ORDER BY e.occurred_at,e.id) AS sequence_number,COUNT(*) OVER(PARTITION BY e.knowledge_node_id) AS evidence_count FROM edu_learning_evidence e WHERE e.organization_id=$1 AND e.class_id=$2 AND e.student_membership_id=$3 AND e.textbook_edition_id=$4 AND e.evidence_status='teacher_verified') SELECT n.id AS \"nodeId\",n.node_code AS \"nodeCode\",n.name AS \"nodeName\",r.sequence_number AS \"sequenceNumber\",r.occurred_at AS \"occurredAt\",r.is_correct AS \"isCorrect\",CASE WHEN r.earned_score IS NOT NULL AND r.total_score>0 THEN ROUND(r.earned_score/NULLIF(r.total_score,0)*100,1) ELSE NULL END AS \"scoreRate\",r.evidence_count AS \"evidenceCount\" FROM ranked r JOIN edu_knowledge_nodes n ON n.id=r.knowledge_node_id WHERE n.node_type IN ('knowledge_point','skill','competency') ORDER BY n.sort_order,r.occurred_at,r.sequence_number LIMIT 600",
          [school.organization_id,classId,studentMembershipId,textbookEditionId]),
        pool.query(
          "SELECT COUNT(*)::int AS \"learningSessionCount\",COUNT(*) FILTER(WHERE status='completed')::int AS \"completedSessionCount\",COALESCE(SUM(total_duration_seconds),0)::int AS \"totalDurationSeconds\",MAX(last_activity_at) AS \"lastActivityAt\" FROM edu_student_course_learning_sessions WHERE organization_id=$1 AND class_id=$2 AND student_membership_id=$3",
          [school.organization_id,classId,studentMembershipId]),
      ]);
      const response=withOwnerResponseHeaders(apiSuccess({student:student.rows[0],timeline:timeline.rows,nodeTrends:trends.rows,summary:summary.rows[0],methodology:{timeline:'课程学习场次为学习过程记录；知识点表现只纳入 teacher_verified 学习证据。',trend:'同一教材版本知识点按证据发生时间排序；不同试卷难度未作标准化，不应单独视为因果或掌握结论。',duration:'课程时长是设备前台可见时长估算，不代表注意力。',missing:'没有记录表示尚无可用证据，不代表学生未掌握。'}}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    }catch(error){
      console.error('[edu] student growth archive failed',error);
      return ownerApiError('EDU_STUDENT_GROWTH_UNAVAILABLE',503,'学生成长档案暂不可用，请确认迁移 011、013、023 已执行',headers);
    }
  });
}
