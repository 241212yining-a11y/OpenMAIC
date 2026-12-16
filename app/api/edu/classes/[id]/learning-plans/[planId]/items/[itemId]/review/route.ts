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
function getPool(){const connectionString=process.env.DATABASE_URL?.trim();if(!connectionString)throw new Error('DATABASE_URL is not configured');globalThis.__openmaicEduPool??=new Pool({connectionString,max:5,idleTimeoutMillis:30_000,connectionTimeoutMillis:5_000,ssl:process.env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:undefined});return globalThis.__openmaicEduPool;}
type School={id:string;organization_id:string;role:'teacher'|'school_admin'};
async function schoolFor(principal:OwnerPrincipal):Promise<School|null>{
 if(principal.kind!=='user'||principal.assurance!=='verified')return null;
 const r=await getPool().query<School>(`SELECT m.id,m.organization_id,m.role FROM edu_memberships m JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active' WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin') ORDER BY m.created_at LIMIT 2`,[principal.ownerId]);
 return r.rows.length===1?r.rows[0]:null;
}
const schema=z.object({decision:z.enum(['accepted','returned']),feedback:z.string().trim().max(3000).default('')}).strict().superRefine((v,ctx)=>{if(v.decision==='returned'&&!v.feedback)ctx.addIssue({code:z.ZodIssueCode.custom,message:'退回学生修改时必须填写反馈',path:['feedback']});});
const uuid=(v:string)=>/^[0-9a-f-]{36}$/i.test(v);

export async function POST(request:Request,{params}:{params:Promise<{id:string;planId:string;itemId:string}>}){
 const {id:classId,planId,itemId}=await params;
 if(![classId,planId,itemId].every(uuid))return ownerNotFound(new Headers());
 if(!sameOriginRequest(request))return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
 return withRequestOwner(request,async(principal,headers)=>{
  const body=await readJsonBody(request,MAX_COMMAND_BODY_BYTES);if(!body.ok)return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
  const parsed=schema.safeParse(body.value);if(!parsed.success)return ownerApiError('INVALID_INPUT',400,parsed.error.issues[0]?.message||'审核信息无效',headers);
  try{
   const school=await schoolFor(principal);if(!school)return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
   const r=await getPool().query(
    `UPDATE edu_student_learning_plan_items i
        SET review_status=$6,teacher_feedback=$7,reviewed_by_membership_id=$5,reviewed_at=now()
       FROM edu_student_learning_plans p,edu_classes c
      WHERE i.organization_id=$1 AND i.plan_id=$3 AND i.id=$4
        AND p.organization_id=i.organization_id AND p.id=i.plan_id AND p.class_id=$2
        AND p.student_visible_at IS NOT NULL
        AND c.organization_id=p.organization_id AND c.id=p.class_id AND c.status='active'
        AND i.student_status='submitted'
        AND ($8::text='school_admin' OR EXISTS(
          SELECT 1 FROM edu_class_members tm WHERE tm.organization_id=p.organization_id
           AND tm.class_id=p.class_id AND tm.membership_id=$5 AND tm.member_type='teacher'))
      RETURNING i.id AS "itemId",i.review_status AS "reviewStatus",i.teacher_feedback AS "teacherFeedback",i.reviewed_at AS "reviewedAt"`,
    [school.organization_id,classId,planId,itemId,school.id,parsed.data.decision,parsed.data.feedback,school.role]);
   if(!r.rows[0])return ownerNotFound(headers);
   const response=withOwnerResponseHeaders(apiSuccess({review:r.rows[0],learningEvidenceCreated:false}),headers);response.headers.set('Cache-Control','private, no-store');return response;
  }catch(error){console.error('[edu] student task review failed',error);return ownerApiError('STUDENT_TASK_REVIEW_FAILED',503,'审核学生学习反馈失败，请确认迁移 020 已执行',headers);}
 });
}
