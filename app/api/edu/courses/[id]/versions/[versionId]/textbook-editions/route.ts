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
function getPool() {
  const connectionString=process.env.DATABASE_URL?.trim();
  if(!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({connectionString,max:5,idleTimeoutMillis:30_000,connectionTimeoutMillis:5_000,ssl:process.env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:undefined});
  return globalThis.__openmaicEduPool;
}
type School={id:string;organization_id:string;role:'teacher'|'school_admin'};
async function schoolFor(principal:OwnerPrincipal):Promise<School|null>{
  if(principal.kind!=='user'||principal.assurance!=='verified') return null;
  const r=await getPool().query<School>(
    `SELECT m.id,m.organization_id,m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`,[principal.ownerId]);
  return r.rows.length===1?r.rows[0]:null;
}
const schema=z.object({textbookEditionId:z.string().uuid(),isPrimary:z.boolean().default(true)}).strict();
type Params={params:Promise<{id:string;versionId:string}>};


export async function GET(request:Request,{params}:Params){
  const {id,versionId}=await params;
  if(!/^[0-9a-f-]{36}$/i.test(id)||! /^[0-9a-f-]{36}$/i.test(versionId)) return ownerNotFound(new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    try{
      const school=await schoolFor(principal);
      if(!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      const access=await getPool().query(
        `SELECT 1 FROM edu_courses c JOIN edu_course_versions v
           ON v.organization_id=c.organization_id AND v.course_id=c.id
          WHERE c.organization_id=$1 AND c.id=$2 AND v.id=$3
            AND ($4::text='school_admin' OR c.owner_membership_id=$5)`,
        [school.organization_id,id,versionId,school.role,school.id]);
      if(!access.rows[0]) return ownerNotFound(headers);
      const rows=await getPool().query(
        `SELECT p.textbook_edition_id AS "textbookEditionId",p.is_primary AS "isPrimary",
                e.subject_name AS "subjectName",e.grade_name AS "gradeName",e.edition_name AS "editionName",
                e.publisher_name AS "publisherName",e.textbook_name AS "textbookName",e.volume_name AS "volumeName"
           FROM edu_course_version_textbook_editions p
           JOIN edu_textbook_editions e ON e.id=p.textbook_edition_id
          WHERE p.organization_id=$1 AND p.course_version_id=$2
          ORDER BY p.is_primary DESC,e.subject_name,e.grade_name,e.edition_name`,
        [school.organization_id,versionId]);
      const response=withOwnerResponseHeaders(apiSuccess({bindings:rows.rows}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    }catch(error){
      console.error('[edu] course textbook bindings read failed',error);
      return ownerApiError('COURSE_TEXTBOOK_BINDINGS_UNAVAILABLE',503,'无法读取课程教材绑定，请确认迁移 011、015 已执行',headers);
    }
  });
}

export async function POST(request:Request,{params}:Params){
  const {id,versionId}=await params;
  if(!/^[0-9a-f-]{36}$/i.test(id)||! /^[0-9a-f-]{36}$/i.test(versionId)) return ownerNotFound(new Headers());
  if(!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    const body=await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if(!body.ok) return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed=schema.safeParse(body.value);
    if(!parsed.success) return ownerApiError('INVALID_INPUT',400,'教材版本绑定参数无效',headers);
    try {
      const school=await schoolFor(principal);
      if(!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      const client=await getPool().connect();
      try {
        await client.query('BEGIN');
        const course=await client.query(
          `SELECT c.id FROM edu_courses c JOIN edu_course_versions v
             ON v.organization_id=c.organization_id AND v.course_id=c.id
            WHERE c.organization_id=$1 AND c.id=$2 AND v.id=$3
              AND ($4::text='school_admin' OR c.owner_membership_id=$5)
            FOR SHARE OF c,v`,
          [school.organization_id,id,versionId,school.role,school.id]);
        if(!course.rows[0]){await client.query('ROLLBACK');return ownerNotFound(headers);}
        const edition=await client.query(
          `SELECT id FROM edu_textbook_editions WHERE id=$1 AND status='active' FOR SHARE`,
          [parsed.data.textbookEditionId]);
        if(!edition.rows[0]){await client.query('ROLLBACK');return ownerApiError('TEXTBOOK_EDITION_NOT_ACTIVE',409,'只能绑定已审核启用的教材版本',headers);}
        if(parsed.data.isPrimary){
          await client.query(
            `UPDATE edu_course_version_textbook_editions SET is_primary=false
              WHERE organization_id=$1 AND course_version_id=$2 AND is_primary=true`,
            [school.organization_id,versionId]);
        }
        await client.query(
          `INSERT INTO edu_course_version_textbook_editions(organization_id,course_version_id,textbook_edition_id,is_primary)
           VALUES($1,$2,$3,$4)
           ON CONFLICT(organization_id,course_version_id,textbook_edition_id)
           DO UPDATE SET is_primary=EXCLUDED.is_primary`,
          [school.organization_id,versionId,parsed.data.textbookEditionId,parsed.data.isPrimary]);
        await client.query('COMMIT');
        const response=withOwnerResponseHeaders(apiSuccess({bound:true,courseId:id,courseVersionId:versionId,textbookEditionId:parsed.data.textbookEditionId,isPrimary:parsed.data.isPrimary}),headers);
        response.headers.set('Cache-Control','private, no-store');
        return response;
      } catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}
      finally{client.release();}
    } catch(error){
      console.error('[edu] course textbook binding failed',error);
      return ownerApiError('COURSE_TEXTBOOK_BIND_FAILED',503,'教材版本绑定失败，请确认迁移 011、015 已执行',headers);
    }
  });
}
