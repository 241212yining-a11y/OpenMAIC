import 'server-only';

import { Pool } from 'pg';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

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

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id:classId}=await params;
  if(!/^[0-9a-f-]{36}$/i.test(classId)) return ownerNotFound(new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    try{
      const school=await schoolFor(principal);
      if(!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const access=await getPool().query(
        `SELECT c.id FROM edu_classes c
          WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active'
            AND ($3::text='school_admin' OR EXISTS (
              SELECT 1 FROM edu_class_members cm WHERE cm.organization_id=c.organization_id
                AND cm.class_id=c.id AND cm.membership_id=$4 AND cm.member_type='teacher'))
          LIMIT 1`,[school.organization_id,classId,school.role,school.id]);
      if(!access.rows[0]) return ownerNotFound(headers);
      const editions=await getPool().query(
        `SELECT DISTINCT e.id AS "textbookEditionId",c.id AS "courseId",e.subject_name AS "subjectName",
                e.grade_name AS "gradeName",e.edition_name AS "editionName",
                e.publisher_name AS "publisherName",e.textbook_name AS "textbookName",
                e.volume_name AS "volumeName",c.title AS "courseTitle"
           FROM edu_class_courses cc
           JOIN edu_courses c ON c.organization_id=cc.organization_id AND c.id=cc.course_id
           JOIN edu_class_course_publications pub
             ON pub.organization_id=cc.organization_id AND pub.class_id=cc.class_id AND pub.course_id=cc.course_id
           JOIN LATERAL (
             SELECT v.id FROM edu_course_versions v
              WHERE v.organization_id=c.organization_id AND v.course_id=c.id
              ORDER BY v.version_number DESC LIMIT 1
           ) latest ON true
           JOIN edu_course_version_textbook_editions b
             ON b.organization_id=cc.organization_id AND b.course_version_id=latest.id
           JOIN edu_textbook_editions e ON e.id=b.textbook_edition_id AND e.status='active'
          WHERE cc.organization_id=$1 AND cc.class_id=$2
          ORDER BY e.subject_name,e.grade_name,e.edition_name,c.title`,
        [school.organization_id,classId]);
      const response=withOwnerResponseHeaders(apiSuccess({editions:editions.rows}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    }catch(error){
      console.error('[edu] class knowledge catalog failed',error);
      return ownerApiError('EDU_KNOWLEDGE_CATALOG_UNAVAILABLE',503,'无法读取班级已发布课程的教材目录，请确认迁移 011、015 已执行',headers);
    }
  });
}
