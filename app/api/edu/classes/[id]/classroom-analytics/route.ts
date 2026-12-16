import 'server-only';
import { Pool } from 'pg';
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
type Actor={id:string;organization_id:string;role:'teacher'|'school_admin'};
async function resolveActor(principal:OwnerPrincipal):Promise<Actor|null>{
  if(principal.kind!=='user'||principal.assurance!=='verified')return null;
  const r=await getPool().query<Actor>(
    'SELECT m.id,m.organization_id,m.role FROM edu_memberships m JOIN edu_organizations o ON o.id=m.organization_id AND o.status=$2 WHERE m.upstream_user_id=$1 AND m.status=$2 AND m.role IN ($3,$4) ORDER BY m.created_at LIMIT 2',
    [principal.ownerId,'active','teacher','school_admin']);
  return r.rows.length===1?r.rows[0]:null;
}
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id:classId}=await params;
  if(!/^[0-9a-f-]{36}$/i.test(classId))return ownerNotFound(new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    try{
      const actor=await resolveActor(principal);
      if(!actor)return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      const pool=getPool();
      const allowed=await pool.query(
        'SELECT 1 FROM edu_classes c WHERE c.organization_id=$1 AND c.id=$2 AND c.status=$5 AND ($3=$6 OR EXISTS(SELECT 1 FROM edu_class_members cm WHERE cm.organization_id=c.organization_id AND cm.class_id=c.id AND cm.membership_id=$4 AND cm.member_type=$7))',
        [actor.organization_id,classId,actor.role,actor.id,'active','school_admin','teacher']);
      if(!allowed.rows[0])return ownerNotFound(headers);
      const courseId=new URL(request.url).searchParams.get('courseId');
      if(courseId&&!/^[0-9a-f-]{36}$/i.test(courseId))return ownerApiError('INVALID_INPUT',400,'课程编号无效',headers);
      const values=[actor.organization_id,classId,...(courseId?[courseId]:[])];
      const filter=courseId?' AND s.course_id=$3':'';
      const filterA=courseId?' AND a.course_id=$3':'';
      const correctParam=courseId?'$4':'$3';
      const [sessions,pages,students,questions]=await Promise.all([
        pool.query(
          'SELECT s.id AS "learningSessionId",s.course_id AS "courseId",c.title AS "courseTitle",m.display_name AS "studentName",s.status,s.started_at AS "startedAt",s.completed_at AS "completedAt",s.total_duration_seconds AS "totalDurationSeconds",(SELECT COUNT(*)::int FROM edu_student_scene_progress p WHERE p.organization_id=s.organization_id AND p.learning_session_id=s.id) AS "visitedPageCount" FROM edu_student_course_learning_sessions s JOIN edu_courses c ON c.organization_id=s.organization_id AND c.id=s.course_id JOIN edu_memberships m ON m.organization_id=s.organization_id AND m.id=s.student_membership_id WHERE s.organization_id=$1 AND s.class_id=$2'+filter+' ORDER BY s.started_at DESC LIMIT 500',values),
        pool.query(
          'SELECT p.scene_id AS "sceneId",MAX(p.scene_title) AS "sceneTitle",COUNT(DISTINCT p.student_membership_id)::int AS "learnerCount",SUM(p.total_duration_seconds)::int AS "totalDurationSeconds",ROUND(AVG(p.total_duration_seconds))::int AS "averageDurationSeconds",MAX(p.total_duration_seconds)::int AS "maxDurationSeconds",SUM(p.visit_count)::int AS "totalVisits",COUNT(*) FILTER(WHERE p.completed_at IS NOT NULL)::int AS "completedCount" FROM edu_student_scene_progress p JOIN edu_student_course_learning_sessions s ON s.organization_id=p.organization_id AND s.id=p.learning_session_id WHERE p.organization_id=$1 AND p.class_id=$2'+filter+' GROUP BY p.scene_id ORDER BY p.scene_id',values),
        pool.query(
          'SELECT m.display_name AS "studentName",p.scene_id AS "sceneId",p.scene_title AS "sceneTitle",p.first_entered_at AS "firstEnteredAt",p.last_entered_at AS "lastEnteredAt",p.completed_at AS "completedAt",p.total_duration_seconds AS "durationSeconds",p.visit_count AS "visitCount",s.started_at AS "learningStartedAt",s.completed_at AS "learningCompletedAt",c.title AS "courseTitle" FROM edu_student_scene_progress p JOIN edu_student_course_learning_sessions s ON s.organization_id=p.organization_id AND s.id=p.learning_session_id JOIN edu_memberships m ON m.organization_id=p.organization_id AND m.id=p.student_membership_id JOIN edu_courses c ON c.organization_id=p.organization_id AND c.id=p.course_id WHERE p.organization_id=$1 AND p.class_id=$2'+filter+' ORDER BY p.last_entered_at DESC LIMIT 1000',values),
        pool.query(
          "SELECT a.scene_id AS \"sceneId\",answer.key AS \"questionId\",COUNT(*)::int AS \"attemptCount\",COUNT(q.status)::int AS \"gradedCount\",COUNT(*) FILTER(WHERE q.status="+correctParam+")::int AS \"correctCount\",ROUND(COUNT(*) FILTER(WHERE q.status="+correctParam+")::numeric*100/NULLIF(COUNT(q.status),0),1) AS \"accuracyPercent\" FROM edu_student_quiz_attempts a CROSS JOIN LATERAL jsonb_each(a.answers) answer LEFT JOIN LATERAL jsonb_to_recordset(a.objective_results) AS q(\"questionId\" text,status text) ON q.\"questionId\"=answer.key WHERE a.organization_id=$1 AND a.class_id=$2"+filterA+" GROUP BY a.scene_id,answer.key ORDER BY a.scene_id,answer.key LIMIT 1000",

          [...values,'correct']),

      ]);
      const response=withOwnerResponseHeaders(apiSuccess({sessions:sessions.rows,pageSummary:pages.rows,studentPages:students.rows,questionStats:questions.rows}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    }catch(error){
      console.error('[edu] classroom analytics failed',error);
      return ownerApiError('EDU_CLASSROOM_ANALYTICS_UNAVAILABLE',503,'课堂教学记录暂不可用，请确认数据库迁移 023 已执行',headers);
    }
  });
}
