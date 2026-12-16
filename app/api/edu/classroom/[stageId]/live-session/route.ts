import 'server-only';

import { Pool } from 'pg';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { resolveEduStageStudentAccess } from '@/lib/server/edu/classroom-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
declare global { var __openmaicEduPool: Pool | undefined; }
function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({ connectionString,max:5,idleTimeoutMillis:30_000,connectionTimeoutMillis:5_000,ssl:process.env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:undefined });
  return globalThis.__openmaicEduPool;
}

export async function GET(request: Request,{params}:{params:Promise<{stageId:string}>}) {
  const {stageId}=await params;
  if(!/^stage-[A-Za-z0-9_-]{4,80}$/.test(stageId))return ownerNotFound(new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    try{
      const access=await resolveEduStageStudentAccess(principal,stageId);
      if(!access?.isStudent||!access.allowed)return ownerNotFound(headers);
      const result=await getPool().query(
        `SELECT s.id,s.title,s.status,s.started_at AS "startedAt",s.ended_at AS "endedAt",
                s.allow_forward_skip AS "allowForwardSkip",
                s.allow_free_navigation AS "allowFreeNavigation",
                s.require_quiz_completion AS "requireQuizCompletion",
                c.title AS "courseTitle"
           FROM edu_live_classroom_sessions s
           JOIN edu_courses c ON c.organization_id=s.organization_id AND c.id=s.course_id
           JOIN edu_class_members cm ON cm.organization_id=s.organization_id AND cm.class_id=s.class_id
             AND cm.member_type='student'
           JOIN edu_memberships m ON m.organization_id=cm.organization_id AND m.id=cm.membership_id
             AND m.upstream_user_id=$2 AND m.role='student' AND m.status='active'
             AND m.identity_source IN ('school_sso','school_sis','school_managed')
             AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL AND m.identity_verified_at IS NOT NULL
          WHERE s.organization_id=$1 AND s.course_id=$3 AND s.native_stage_id=$4
            AND s.status IN ('live','paused','ended')
          ORDER BY s.created_at DESC LIMIT 1`,
        [access.organizationId,principal.ownerId,access.courseId,stageId],
      );
      const response=withOwnerResponseHeaders(apiSuccess({session:result.rows[0]??null}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    }catch(error){
      console.error('[edu] student live classroom status failed',error);
      return ownerApiError('EDU_LIVE_CLASSROOM_STATUS_UNAVAILABLE',503,'课堂状态暂时无法读取，请稍后重试',headers);
    }
  });
}
