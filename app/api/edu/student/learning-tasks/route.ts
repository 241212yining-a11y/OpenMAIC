import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';
import { sameOriginRequest } from '@/lib/server/edu/managed-accounts';

export const runtime='nodejs';
export const dynamic='force-dynamic';
declare global { var __openmaicEduPool: Pool | undefined; }
function getPool(){const connectionString=process.env.DATABASE_URL?.trim();if(!connectionString)throw new Error('DATABASE_URL is not configured');globalThis.__openmaicEduPool??=new Pool({connectionString,max:5,idleTimeoutMillis:30_000,connectionTimeoutMillis:5_000,ssl:process.env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:undefined});return globalThis.__openmaicEduPool;}
type Student={id:string;organization_id:string};
async function resolveStudent(principal:OwnerPrincipal):Promise<Student|null>{
 if(principal.kind!=='user'||principal.assurance!=='verified')return null;
 const r=await getPool().query<Student>(`SELECT m.id,m.organization_id FROM edu_memberships m JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active' WHERE m.upstream_user_id=$1 AND m.role='student' AND m.status='active' AND m.identity_source IN ('school_sso','school_sis','school_managed') AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL AND m.identity_verified_at IS NOT NULL ORDER BY m.created_at LIMIT 2`,[principal.ownerId]);
 return r.rows.length===1?r.rows[0]:null;
}
const submissionSchema=z.object({itemId:z.string().uuid(),response:z.string().trim().min(1).max(10000)}).strict();

export async function GET(request:Request){
 return withRequestOwner(request,async(principal,headers)=>{
  try{
   const student=await resolveStudent(principal);if(!student)return ownerApiError('TRUSTED_STUDENT_IDENTITY_REQUIRED',403,'当前登录身份未通过学校可信身份核验，暂不能访问学习任务',headers);
   const result=await getPool().query(
    `SELECT p.id AS "planId",p.title,p.student_visible_at AS "publishedAt",c.id AS "classId",c.name AS "className",course.title AS "courseTitle",
       i.id AS "itemId",i.sequence_number AS "sequenceNumber",i.activity_type AS "activityType",i.planned_for AS "plannedFor",
       i.student_note AS "studentNote",i.student_status AS "studentStatus",i.student_response AS "studentResponse",i.student_submitted_at AS "submittedAt",
       i.review_status AS "reviewStatus",i.teacher_feedback AS "teacherFeedback",i.reviewed_at AS "reviewedAt",
       n.node_code AS "nodeCode",n.name AS "nodeName",e.subject_name AS "subjectName",e.grade_name AS "gradeName",e.edition_name AS "editionName"
      FROM edu_student_learning_plans p
      JOIN edu_classes c ON c.organization_id=p.organization_id AND c.id=p.class_id AND c.status='active'
      JOIN edu_class_members cm ON cm.organization_id=p.organization_id AND cm.class_id=p.class_id AND cm.membership_id=p.student_membership_id AND cm.member_type='student'
      JOIN edu_memberships m ON m.organization_id=p.organization_id AND m.id=p.student_membership_id AND m.id=$2 AND m.role='student' AND m.status='active'
        AND m.identity_source IN ('school_sso','school_sis','school_managed') AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL AND m.identity_verified_at IS NOT NULL
      JOIN edu_courses course ON course.organization_id=p.organization_id AND course.id=p.course_id AND course.status='published'
      JOIN edu_textbook_editions e ON e.id=p.textbook_edition_id
      JOIN edu_student_learning_plan_items i ON i.organization_id=p.organization_id AND i.plan_id=p.id
      JOIN edu_knowledge_nodes n ON n.textbook_edition_id=i.textbook_edition_id AND n.id=i.knowledge_node_id
     WHERE p.organization_id=$1 AND p.student_membership_id=$2 AND p.student_visible_at IS NOT NULL AND p.status IN ('active','completed')
     ORDER BY p.student_visible_at DESC,i.sequence_number LIMIT 500`,
    [student.organization_id,student.id]);
   const response=withOwnerResponseHeaders(apiSuccess({tasks:result.rows}),headers);response.headers.set('Cache-Control','private, no-store');return response;
  }catch(error){console.error('[edu] student learning tasks failed',error);return ownerApiError('STUDENT_TASKS_UNAVAILABLE',503,'暂时无法读取学习任务，请稍后重试',headers);}
 });
}

export async function POST(request:Request){
 if(!sameOriginRequest(request))return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
 return withRequestOwner(request,async(principal,headers)=>{
  const body=await readJsonBody(request,MAX_COMMAND_BODY_BYTES);if(!body.ok)return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
  const parsed=submissionSchema.safeParse(body.value);if(!parsed.success)return ownerApiError('INVALID_INPUT',400,'学习任务反馈格式无效',headers);
  try{
   const student=await resolveStudent(principal);if(!student)return ownerApiError('TRUSTED_STUDENT_IDENTITY_REQUIRED',403,'当前登录身份未通过学校可信身份核验',headers);
   const result=await getPool().query(
    `UPDATE edu_student_learning_plan_items i SET student_status='submitted',student_response=$3,student_submitted_at=now(),review_status='pending',teacher_feedback=NULL,reviewed_by_membership_id=NULL,reviewed_at=NULL
      FROM edu_student_learning_plans p,edu_class_members cm,edu_classes c
     WHERE i.organization_id=$1 AND i.id=$2 AND p.organization_id=i.organization_id AND p.id=i.plan_id
       AND p.student_membership_id=$4 AND p.student_visible_at IS NOT NULL AND p.status IN ('active','completed')
       AND cm.organization_id=p.organization_id AND cm.class_id=p.class_id AND cm.membership_id=$4 AND cm.member_type='student'
       AND c.organization_id=p.organization_id AND c.id=p.class_id AND c.status='active'
       AND (i.student_status IN ('planned','in_progress') OR (i.student_status='submitted' AND i.review_status='returned'))
     RETURNING i.id AS "itemId",i.student_status AS "studentStatus",i.student_submitted_at AS "submittedAt",i.review_status AS "reviewStatus"`,
    [student.organization_id,parsed.data.itemId,parsed.data.response,student.id]);
   if(!result.rows[0])return ownerApiError('TASK_NOT_AVAILABLE',404,'学习任务不存在、尚未发布或已提交',headers);
   const response=withOwnerResponseHeaders(apiSuccess({submission:result.rows[0],evidenceStatus:'pending_teacher_review'}),headers);response.headers.set('Cache-Control','private, no-store');return response;
  }catch(error){console.error('[edu] student task submission failed',error);return ownerApiError('STUDENT_TASK_SUBMISSION_FAILED',503,'提交学习反馈失败，请稍后重试',headers);}
 });
}
