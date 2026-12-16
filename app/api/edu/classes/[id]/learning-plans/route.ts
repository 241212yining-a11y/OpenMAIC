import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';
import { sameOriginRequest } from '@/lib/server/edu/managed-accounts';

export const runtime='nodejs';
export const dynamic='force-dynamic';
declare global { var __openmaicEduPool: Pool | undefined; }
function getPool(){
  const connectionString=process.env.DATABASE_URL?.trim();
  if(!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({connectionString,max:5,idleTimeoutMillis:30_000,connectionTimeoutMillis:5_000,ssl:process.env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:undefined});
  return globalThis.__openmaicEduPool;
}
type School={id:string;organization_id:string;role:'teacher'|'school_admin'};
async function schoolFor(principal:OwnerPrincipal):Promise<School|null>{
  if(principal.kind!=='user'||principal.assurance!=='verified')return null;
  const r=await getPool().query<School>(`SELECT m.id,m.organization_id,m.role FROM edu_memberships m
    JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
    WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
    ORDER BY m.created_at LIMIT 2`,[principal.ownerId]);
  return r.rows.length===1?r.rows[0]:null;
}
const schema=z.object({
  studentMembershipId:z.string().uuid(),
  courseId:z.string().uuid(),
  textbookEditionId:z.string().uuid(),
  title:z.string().trim().min(1).max(160),
  teacherNote:z.string().trim().max(2000).default(''),
  items:z.array(z.object({
    nodeId:z.string().uuid(),
    activityType:z.enum(['prerequisite_diagnostic','targeted_review','practice','teacher_observation']),
    plannedFor:z.string().date().nullable().optional(),
    teacherNote:z.string().trim().max(1000).default(''),
    studentNote:z.string().trim().max(1000).default(''),
  }).strict()).min(1).max(50),
}).strict().superRefine((v,ctx)=>{
  const ids=v.items.map(x=>x.nodeId);
  if(new Set(ids).size!==ids.length)ctx.addIssue({code:z.ZodIssueCode.custom,message:'学习计划中不能重复安排同一知识点',path:['items']});
});
const validId=(v:string)=>/^[0-9a-f-]{36}$/i.test(v);

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id:classId}=await params;
  if(!validId(classId))return ownerNotFound(new Headers());
  const studentId=new URL(request.url).searchParams.get('studentMembershipId');
  if(!studentId||!validId(studentId))return ownerApiError('INVALID_QUERY',400,'学生参数无效',new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    try{
      const school=await schoolFor(principal);
      if(!school)return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      const access=await getPool().query(
        `SELECT c.id FROM edu_classes c WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active'
          AND ($3::text='school_admin' OR EXISTS(SELECT 1 FROM edu_class_members cm
            WHERE cm.organization_id=c.organization_id AND cm.class_id=c.id
              AND cm.membership_id=$4 AND cm.member_type='teacher'))`,
        [school.organization_id,classId,school.role,school.id]);
      if(!access.rows[0])return ownerNotFound(headers);
      const rows=await getPool().query(
        `SELECT p.id,p.title,p.teacher_note AS "teacherNote",p.status,p.student_visible_at AS "publishedAt",p.created_at AS "createdAt",
                e.subject_name AS "subjectName",e.grade_name AS "gradeName",e.edition_name AS "editionName",
                COALESCE(jsonb_agg(jsonb_build_object(
                  'id',i.id,'nodeId',i.knowledge_node_id,'nodeCode',n.node_code,'nodeName',n.name,
                  'sequenceNumber',i.sequence_number,'activityType',i.activity_type,
                  'plannedFor',i.planned_for,'status',i.status,'teacherNote',i.teacher_note,
                  'completionNote',i.completion_note,'completedAt',i.completed_at,
                  'studentStatus',i.student_status,'studentResponse',i.student_response,'studentSubmittedAt',i.student_submitted_at,'reviewStatus',i.review_status,'teacherFeedback',i.teacher_feedback,'reviewedAt',i.reviewed_at
                ) ORDER BY i.sequence_number) FILTER(WHERE i.id IS NOT NULL),'[]'::jsonb) AS items
           FROM edu_student_learning_plans p
           JOIN edu_class_members current_member ON current_member.organization_id=p.organization_id
             AND current_member.class_id=p.class_id AND current_member.membership_id=p.student_membership_id
             AND current_member.member_type='student'
           JOIN edu_memberships student ON student.organization_id=p.organization_id
             AND student.id=p.student_membership_id AND student.role='student' AND student.status='active'
             AND student.identity_source IN ('school_sso','school_sis','school_managed')
             AND student.identity_issuer IS NOT NULL AND student.identity_subject IS NOT NULL
             AND student.identity_verified_at IS NOT NULL
           JOIN edu_textbook_editions e ON e.id=p.textbook_edition_id
           LEFT JOIN edu_student_learning_plan_items i ON i.organization_id=p.organization_id AND i.plan_id=p.id
           LEFT JOIN edu_knowledge_nodes n ON n.textbook_edition_id=i.textbook_edition_id AND n.id=i.knowledge_node_id
          WHERE p.organization_id=$1 AND p.class_id=$2 AND p.student_membership_id=$3
          GROUP BY p.id,e.id ORDER BY p.created_at DESC LIMIT 100`,
        [school.organization_id,classId,studentId]);
      const response=withOwnerResponseHeaders(apiSuccess({plans:rows.rows}),headers);
      response.headers.set('Cache-Control','private, no-store');return response;
    }catch(error){console.error('[edu] learning plans list failed',error);return ownerApiError('LEARNING_PLANS_UNAVAILABLE',503,'无法读取个性化学习计划，请确认迁移 017 已执行',headers);}
  });
}

export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id:classId}=await params;
  if(!validId(classId))return ownerNotFound(new Headers());
  if(!sameOriginRequest(request))return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    const body=await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if(!body.ok)return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed=schema.safeParse(body.value);
    if(!parsed.success)return ownerApiError('INVALID_INPUT',400,'学习计划格式无效：'+parsed.error.issues.slice(0,4).map(x=>x.message).join('；'),headers);
    try{
      const school=await schoolFor(principal);
      if(!school)return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      const d=parsed.data,client=await getPool().connect();
      try{
        await client.query('BEGIN');
        const access=await client.query(
          `SELECT c.id AS class_id FROM edu_classes c
            LEFT JOIN edu_class_members teacher ON teacher.organization_id=c.organization_id
              AND teacher.class_id=c.id AND teacher.membership_id=$4 AND teacher.member_type='teacher'
            JOIN edu_class_members student_member ON student_member.organization_id=c.organization_id
              AND student_member.class_id=c.id AND student_member.membership_id=$5 AND student_member.member_type='student'
            JOIN edu_memberships student ON student.organization_id=c.organization_id AND student.id=student_member.membership_id
              AND student.role='student' AND student.status='active'
              AND student.identity_source IN ('school_sso','school_sis','school_managed')
              AND student.identity_issuer IS NOT NULL AND student.identity_subject IS NOT NULL
              AND student.identity_verified_at IS NOT NULL
            JOIN edu_class_courses cc ON cc.organization_id=c.organization_id AND cc.class_id=c.id AND cc.course_id=$6
            JOIN edu_class_course_publications pub ON pub.organization_id=cc.organization_id
              AND pub.class_id=cc.class_id AND pub.course_id=cc.course_id
            JOIN edu_courses course ON course.organization_id=c.organization_id AND course.id=cc.course_id AND course.status='published'
            JOIN LATERAL(SELECT v.id FROM edu_course_versions v WHERE v.organization_id=course.organization_id
              AND v.course_id=course.id ORDER BY v.version_number DESC LIMIT 1) latest ON true
            JOIN edu_course_version_textbook_editions binding ON binding.organization_id=cc.organization_id
              AND binding.course_version_id=latest.id AND binding.textbook_edition_id=$7
            JOIN edu_textbook_editions edition ON edition.id=binding.textbook_edition_id AND edition.status='active'
           WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active'
             AND ($3::text='school_admin' OR teacher.membership_id=$4)
           LIMIT 1 FOR SHARE OF c,student,course`,
          [school.organization_id,classId,school.role,school.id,d.studentMembershipId,d.courseId,d.textbookEditionId]);
        if(!access.rows[0]){await client.query('ROLLBACK');return ownerNotFound(headers);}
        const nodeIds=d.items.map(x=>x.nodeId);
        const nodes=await client.query(
          `SELECT id FROM edu_knowledge_nodes WHERE textbook_edition_id=$1 AND id=ANY($2::uuid[]) AND status='active'`,
          [d.textbookEditionId,nodeIds]);
        if(nodes.rowCount!==nodeIds.length){await client.query('ROLLBACK');return ownerApiError('INVALID_KNOWLEDGE_NODES',400,'计划包含不属于当前启用教材版本的知识点',headers);}
        const created=await client.query(
          `INSERT INTO edu_student_learning_plans
            (organization_id,class_id,course_id,student_membership_id,textbook_edition_id,title,teacher_note,created_by_membership_id)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [school.organization_id,classId,d.courseId,d.studentMembershipId,d.textbookEditionId,d.title,d.teacherNote,school.id]);
        const planId=created.rows[0].id as string;
        for(let index=0;index<d.items.length;index++){
          const item=d.items[index];
          await client.query(
            `INSERT INTO edu_student_learning_plan_items
              (organization_id,plan_id,textbook_edition_id,knowledge_node_id,sequence_number,activity_type,planned_for,teacher_note,student_note)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [school.organization_id,planId,d.textbookEditionId,item.nodeId,index+1,item.activityType,item.plannedFor??null,item.teacherNote,item.studentNote]);
        }
        await client.query('COMMIT');
        const response=withOwnerResponseHeaders(apiSuccess({created:true,planId,itemCount:d.items.length,status:'active'}),headers);
        response.headers.set('Cache-Control','private, no-store');return response;
      }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}
      finally{client.release();}
    }catch(error){console.error('[edu] learning plan create failed',error);return ownerApiError('LEARNING_PLAN_CREATE_FAILED',503,'创建个性化学习计划失败，请稍后重试',headers);}
  });
}
