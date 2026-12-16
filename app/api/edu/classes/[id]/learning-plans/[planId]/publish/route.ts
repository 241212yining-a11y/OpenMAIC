import 'server-only';

import { Pool } from 'pg';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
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
export async function POST(request:Request,{params}:{params:Promise<{id:string;planId:string}>}){
 const {id:classId,planId}=await params;
 if(!/^[0-9a-f-]{36}$/i.test(classId)||!/^[0-9a-f-]{36}$/i.test(planId))return ownerNotFound(new Headers());
 if(!sameOriginRequest(request))return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
 return withRequestOwner(request,async(principal,headers)=>{
  try{
   const school=await schoolFor(principal);if(!school)return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
   const result=await getPool().query(
    `UPDATE edu_student_learning_plans p SET student_visible_at=COALESCE(p.student_visible_at,now()),published_by_membership_id=COALESCE(p.published_by_membership_id,$4),updated_at=now()
      FROM edu_classes c,edu_class_members sm,edu_memberships student
     WHERE p.organization_id=$1 AND p.class_id=$2 AND p.id=$3 AND p.status='active'
       AND c.organization_id=p.organization_id AND c.id=p.class_id AND c.status='active'
       AND sm.organization_id=p.organization_id AND sm.class_id=p.class_id AND sm.membership_id=p.student_membership_id AND sm.member_type='student'
       AND student.organization_id=p.organization_id AND student.id=p.student_membership_id AND student.role='student' AND student.status='active'
       AND student.identity_source IN ('school_sso','school_sis','school_managed') AND student.identity_issuer IS NOT NULL AND student.identity_subject IS NOT NULL AND student.identity_verified_at IS NOT NULL
       AND ($5::text='school_admin' OR EXISTS(SELECT 1 FROM edu_class_members tm WHERE tm.organization_id=p.organization_id AND tm.class_id=p.class_id AND tm.membership_id=$4 AND tm.member_type='teacher'))
     RETURNING p.id,p.student_visible_at AS "publishedAt",p.student_membership_id AS "studentMembershipId"`,
    [school.organization_id,classId,planId,school.id,school.role]);
   if(!result.rows[0])return ownerNotFound(headers);
   const response=withOwnerResponseHeaders(apiSuccess({published:true,...result.rows[0]}),headers);response.headers.set('Cache-Control','private, no-store');return response;
  }catch(error){console.error('[edu] learning plan publish failed',error);return ownerApiError('LEARNING_PLAN_PUBLISH_FAILED',503,'发布学生学习任务失败，请确认迁移 019 已执行',headers);}
 });
}
