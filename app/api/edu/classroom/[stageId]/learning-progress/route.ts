import 'server-only';

import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { getEduPool, sameOriginRequest } from '@/lib/server/edu/managed-accounts';
import { resolveEduStageStudentAccess } from '@/lib/server/edu/classroom-access';
import { MAX_COMMAND_BODY_BYTES, readJsonBody } from '@/lib/server/generation/run/input';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const schema=z.discriminatedUnion('action',[
  z.object({action:z.enum(['start','resume']),learningSessionId:z.string().uuid().optional()}).strict(),
  z.object({action:z.enum(['enter','heartbeat','complete','finish']),learningSessionId:z.string().uuid(),sceneId:z.string().min(1).max(160).optional()}).strict(),
]);

export async function POST(request:Request,{params}:{params:Promise<{stageId:string}>}){
  const {stageId}=await params;
  if(!/^stage-[A-Za-z0-9_-]{4,80}$/.test(stageId))return ownerNotFound(new Headers());
  if(!sameOriginRequest(request))return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    const body=await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if(!body.ok)return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed=schema.safeParse(body.value);
    if(!parsed.success)return ownerApiError('INVALID_INPUT',400,'学习记录参数无效',headers);
    try{
      const access=await resolveEduStageStudentAccess(principal,stageId);
      if(!access?.isStudent||!access.allowed)return ownerNotFound(headers);
      const pool=getEduPool();
      const student=await pool.query<{id:string;organization_id:string}>(
        `SELECT m.id,m.organization_id FROM edu_memberships m
          JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
         WHERE m.upstream_user_id=$1 AND m.role='student' AND m.status='active'
           AND m.identity_source IN ('school_sso','school_sis','school_managed')
           AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL AND m.identity_verified_at IS NOT NULL
         ORDER BY m.created_at LIMIT 2`,[principal.ownerId]);
      if(student.rows.length!==1||student.rows[0].organization_id!==access.organizationId)return ownerNotFound(headers);
      const membershipId=student.rows[0].id;
      if(parsed.data.action==='resume'){
        if(!parsed.data.learningSessionId)return ownerApiError('INVALID_INPUT',400,'缺少学习会话编号',headers);
        const resumed=await pool.query<{id:string;started_at:string;class_id:string;course_id:string;teacher_session_id:string|null}>(
          `SELECT id,started_at,class_id,course_id,teacher_session_id
             FROM edu_student_course_learning_sessions
            WHERE organization_id=$1 AND student_membership_id=$2 AND stage_id=$3
              AND id=$4 AND status='in_progress'`,
          [access.organizationId,membershipId,stageId,parsed.data.learningSessionId]);
        const sessionRow=resumed.rows[0];
        if(!sessionRow)return ownerNotFound(headers);
        const assignment=await pool.query<{allow_forward_skip:boolean;allow_free_navigation:boolean;require_quiz_completion:boolean}>(
          `SELECT COALESCE(s.allow_forward_skip,true) AS allow_forward_skip,
                  COALESCE(s.allow_free_navigation,true) AS allow_free_navigation,
                  COALESCE(s.require_quiz_completion,false) AS require_quiz_completion
             FROM edu_class_course_publications p
             JOIN edu_class_courses a ON a.organization_id=p.organization_id AND a.class_id=p.class_id AND a.course_id=p.course_id
             LEFT JOIN edu_live_classroom_sessions s ON s.organization_id=a.organization_id AND s.id=$4
            WHERE p.organization_id=$1 AND p.class_id=$2 AND p.course_id=$3 LIMIT 1`,
          [access.organizationId,sessionRow.class_id,sessionRow.course_id,sessionRow.teacher_session_id]);
        if(!assignment.rows[0])return ownerNotFound(headers);
        const document=access.ownerId?await (await getOwnerScopedDocumentStore(access.ownerId)).loadDocument(stageId):null;
        const scenes=[...(document?.scenes??[])].sort((a,b)=>a.order-b.order);
        const progress=await pool.query<{scene_id:string;completed_at:string|null}>(
          `SELECT scene_id,completed_at FROM edu_student_scene_progress
            WHERE organization_id=$1 AND learning_session_id=$2`,
          [access.organizationId,sessionRow.id]);
        const progressByScene=new Map(progress.rows.map(item=>[item.scene_id,item]));
        const resumeScene=scenes.find(item=>!progressByScene.get(item.id)?.completed_at)??scenes[scenes.length-1];
        const completedQuizScenes=progress.rows.filter(item=>item.completed_at).map(item=>item.scene_id);
        const response=withOwnerResponseHeaders(apiSuccess({
          learningSession:{id:sessionRow.id,status:'in_progress',startedAt:sessionRow.started_at},
          settings:{allowForwardSkip:assignment.rows[0].allow_forward_skip,allowFreeNavigation:assignment.rows[0].allow_free_navigation,requireQuizCompletion:assignment.rows[0].require_quiz_completion},
          resumeSceneId:resumeScene?.id??null,
          completedSceneIds:completedQuizScenes
        }),headers);
        response.headers.set('Cache-Control','private, no-store');
        return response;
      }
      if(parsed.data.action==='start'){
        const assignment=await pool.query<{class_id:string;teacher_session_id:string|null;allow_forward_skip:boolean;allow_free_navigation:boolean;require_quiz_completion:boolean}>(
          `SELECT a.class_id,s.id AS teacher_session_id,
                  COALESCE(s.allow_forward_skip,true) AS allow_forward_skip,
                  COALESCE(s.allow_free_navigation,true) AS allow_free_navigation,
                  COALESCE(s.require_quiz_completion,false) AS require_quiz_completion
             FROM edu_class_courses a
             JOIN edu_class_course_publications p ON p.organization_id=a.organization_id AND p.class_id=a.class_id AND p.course_id=a.course_id
             JOIN edu_classes cls ON cls.organization_id=a.organization_id AND cls.id=a.class_id AND cls.status='active'
             JOIN edu_class_members cm ON cm.organization_id=a.organization_id AND cm.class_id=a.class_id AND cm.membership_id=$3 AND cm.member_type='student'
             LEFT JOIN LATERAL (
               SELECT x.id,x.allow_forward_skip,x.allow_free_navigation,x.require_quiz_completion
                 FROM edu_live_classroom_sessions x
                WHERE x.organization_id=a.organization_id AND x.class_id=a.class_id AND x.course_id=a.course_id
                ORDER BY x.created_at DESC LIMIT 1
             ) s ON true
            WHERE a.organization_id=$1 AND a.course_id=$2
            ORDER BY p.published_at DESC LIMIT 1`,
          [access.organizationId,access.courseId,membershipId]);
        const row=assignment.rows[0];
        if(!row)return ownerNotFound(headers);
        const created=await pool.query(
          `INSERT INTO edu_student_course_learning_sessions
             (organization_id,course_id,class_id,student_membership_id,stage_id,teacher_session_id)
           VALUES($1,$2,$3,$4,$5,$6)
           RETURNING id,status,started_at AS "startedAt"`,
          [access.organizationId,access.courseId,row.class_id,membershipId,stageId,row.teacher_session_id]);
        const response=withOwnerResponseHeaders(apiSuccess({
          learningSession:created.rows[0],
          settings:{allowForwardSkip:row.allow_forward_skip,allowFreeNavigation:row.allow_free_navigation,requireQuizCompletion:row.require_quiz_completion}
        }),headers);
        response.headers.set('Cache-Control','private, no-store');
        return response;
      }
      if(!parsed.data.learningSessionId)return ownerApiError('INVALID_INPUT',400,'缺少学习会话编号',headers);
      const session=await pool.query<{id:string;class_id:string;course_id:string}>(
        `SELECT id,class_id,course_id FROM edu_student_course_learning_sessions
          WHERE organization_id=$1 AND student_membership_id=$2 AND stage_id=$3 AND id=$4 AND status='in_progress'`,
        [access.organizationId,membershipId,stageId,parsed.data.learningSessionId]);
      const current=session.rows[0];
      if(!current)return ownerNotFound(headers);
      const sceneId=parsed.data.sceneId;
      if(parsed.data.action!=='finish'&&!sceneId)return ownerApiError('INVALID_INPUT',400,'缺少课程页面编号',headers);
      if(parsed.data.action==='enter'){
        const document=access.ownerId?await (await getOwnerScopedDocumentStore(access.ownerId)).loadDocument(stageId):null;
        const scene=document?.scenes.find(item=>item.id===sceneId);
        if(!scene)return ownerNotFound(headers);
        await pool.query(
          `INSERT INTO edu_student_scene_progress
            (organization_id,learning_session_id,course_id,class_id,student_membership_id,stage_id,scene_id,scene_title)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT(organization_id,learning_session_id,scene_id)
           DO UPDATE SET scene_title=EXCLUDED.scene_title,last_entered_at=now(),last_heartbeat_at=now(),visit_count=edu_student_scene_progress.visit_count+1`,
          [access.organizationId,current.id,current.course_id,current.class_id,membershipId,stageId,sceneId,scene.title||'未命名页面']);
        await pool.query(`UPDATE edu_student_course_learning_sessions SET last_activity_at=now() WHERE organization_id=$1 AND id=$2`,[access.organizationId,current.id]);
      }else if(parsed.data.action==='heartbeat'){
        await pool.query(
          `UPDATE edu_student_scene_progress SET
             total_duration_seconds=total_duration_seconds+LEAST(45,GREATEST(0,FLOOR(EXTRACT(EPOCH FROM (now()-last_heartbeat_at)))::int)),
             last_heartbeat_at=now()
           WHERE organization_id=$1 AND learning_session_id=$2 AND scene_id=$3`,
          [access.organizationId,current.id,sceneId]);
        await pool.query(
          `UPDATE edu_student_course_learning_sessions SET last_activity_at=now(),
             total_duration_seconds=(SELECT COALESCE(SUM(total_duration_seconds),0)::int FROM edu_student_scene_progress WHERE organization_id=$1 AND learning_session_id=$2)
           WHERE organization_id=$1 AND id=$2`,
          [access.organizationId,current.id]);
      }else if(parsed.data.action==='complete'){
        const sceneProgress=await pool.query(
          `SELECT 1 FROM edu_student_scene_progress WHERE organization_id=$1 AND learning_session_id=$2 AND scene_id=$3`,
          [access.organizationId,current.id,sceneId]);
        if(sceneProgress.rowCount===0)return ownerApiError('SCENE_NOT_ENTERED',409,'请先打开本页再标记完成',headers);
        const document=access.ownerId?await (await getOwnerScopedDocumentStore(access.ownerId)).loadDocument(stageId):null;
        const scene=document?.scenes.find(item=>item.id===sceneId);
        if(!scene)return ownerNotFound(headers);
        if(scene.type==='quiz'){
          const attempt=await pool.query(
            `SELECT 1 FROM edu_student_quiz_attempts
              WHERE organization_id=$1 AND student_membership_id=$2 AND stage_id=$3 AND scene_id=$4
                AND learning_session_id=$5 LIMIT 1`,
            [access.organizationId,membershipId,stageId,sceneId,current.id]);
          if(attempt.rowCount===0)return ownerApiError('QUIZ_NOT_SUBMITTED',409,'请先提交本页测验，再继续学习',headers);
        }
        await pool.query(
          `UPDATE edu_student_scene_progress SET completed_at=COALESCE(completed_at,now()),
             total_duration_seconds=total_duration_seconds+LEAST(45,GREATEST(0,FLOOR(EXTRACT(EPOCH FROM (now()-last_heartbeat_at)))::int)),
             last_heartbeat_at=now()
           WHERE organization_id=$1 AND learning_session_id=$2 AND scene_id=$3`,
          [access.organizationId,current.id,sceneId]);
        await pool.query(
          `UPDATE edu_student_course_learning_sessions SET last_activity_at=now(),
             total_duration_seconds=(SELECT COALESCE(SUM(total_duration_seconds),0)::int FROM edu_student_scene_progress WHERE organization_id=$1 AND learning_session_id=$2)
           WHERE organization_id=$1 AND id=$2`,
          [access.organizationId,current.id]);
      }else if(parsed.data.action==='finish'){
        await pool.query(
          `UPDATE edu_student_course_learning_sessions SET status='completed',completed_at=COALESCE(completed_at,now()),last_activity_at=now(),
             total_duration_seconds=(SELECT COALESCE(SUM(total_duration_seconds),0)::int FROM edu_student_scene_progress WHERE organization_id=$1 AND learning_session_id=$2)
           WHERE organization_id=$1 AND id=$2 AND student_membership_id=$3`,
          [access.organizationId,current.id,membershipId]);
      }
      const response=withOwnerResponseHeaders(apiSuccess({saved:true}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    }catch(error){
      console.error('[edu] student learning progress failed',error);
      return ownerApiError('EDU_LEARNING_PROGRESS_UNAVAILABLE',503,'学习记录暂时无法保存，请确认数据库迁移 023 已执行',headers);
    }
  });
}
