import 'server-only';

import { createHash } from 'node:crypto';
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
      WHERE m.upstream_user_id=$1 AND m.status='active'
        AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`,[principal.ownerId]);
  return r.rows.length===1?r.rows[0]:null;
}

const schema=z.object({
  courseVersionId:z.string().uuid(),
  textbookEditionId:z.string().uuid(),
  sceneId:z.string().trim().min(1).max(160),
  questionId:z.string().trim().min(1).max(160),
  itemCode:z.string().trim().min(1).max(120).optional(),
  stem:z.string().trim().min(1).max(12000),
  questionTypeTagCode:z.string().trim().min(1).max(120),
  points:z.number().finite().min(0).max(10000),
  sourceType:z.enum(['teacher_authored','ai_draft','textbook','vendor_import']).default('teacher_authored'),
  knowledgeMappings:z.array(z.object({
    nodeId:z.string().uuid(),
    weight:z.number().finite().gt(0).max(1),
  })).min(1).max(30),
  tags:z.array(z.string().trim().min(1).max(120)).max(30).default([]),
}).strict().superRefine((v,ctx)=>{
  const ids=v.knowledgeMappings.map(x=>x.nodeId);
  if(new Set(ids).size!==ids.length) ctx.addIssue({code:z.ZodIssueCode.custom,message:'知识点不能重复',path:['knowledgeMappings']});
  if(Math.abs(v.knowledgeMappings.reduce((s,x)=>s+x.weight,0)-1)>0.0001) ctx.addIssue({code:z.ZodIssueCode.custom,message:'知识点权重之和必须为 1',path:['knowledgeMappings']});
  if(new Set(v.tags).size!==v.tags.length) ctx.addIssue({code:z.ZodIssueCode.custom,message:'标签不能重复',path:['tags']});
});

type Params={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Params){
  const {id}=await params;
  if(!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    try{
      const school=await schoolFor(principal);
      if(!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      const access=await getPool().query(
        `SELECT c.id FROM edu_courses c WHERE c.organization_id=$1 AND c.id=$2
          AND ($3::text='school_admin' OR c.owner_membership_id=$4)`,
        [school.organization_id,id,school.role,school.id]);
      if(!access.rows[0]) return ownerNotFound(headers);
      const rows=await getPool().query(
        `SELECT i.id,i.item_code AS "itemCode",i.course_version_id AS "courseVersionId",
                i.scene_id AS "sceneId",i.question_id AS "questionId",i.stem_text AS stem,
                i.points,i.status,
                COALESCE((SELECT jsonb_agg(jsonb_build_object('nodeId',k.knowledge_node_id,'nodeCode',n.node_code,'nodeName',n.name,'weight',k.weight,'verificationStatus',k.verification_status) ORDER BY n.sort_order)
                  FROM edu_assessment_item_knowledge k JOIN edu_knowledge_nodes n
                    ON n.textbook_edition_id=k.textbook_edition_id AND n.id=k.knowledge_node_id
                  WHERE k.item_id=i.id),'[]'::jsonb) AS "knowledgeMappings",
                COALESCE((SELECT jsonb_agg(jsonb_build_object('code',t.tag_code,'name',t.name,'type',t.tag_type,'verificationStatus',m.verification_status))
                  FROM edu_assessment_item_tags m JOIN edu_taxonomy_tags t ON t.id=m.tag_id
                  WHERE m.item_id=i.id),'[]'::jsonb) AS tags
           FROM edu_assessment_items i WHERE i.organization_id=$1 AND i.course_id=$2
           ORDER BY i.updated_at DESC LIMIT 500`,[school.organization_id,id]);
      const [editions,tags]=await Promise.all([
        getPool().query(
          `SELECT DISTINCT e.id,pin.course_version_id AS "courseVersionId",v.version_number AS "versionNumber",e.subject_name AS "subjectName",e.grade_name AS "gradeName",
                  e.edition_name AS "editionName",e.publisher_name AS "publisherName",
                  e.textbook_name AS "textbookName",e.volume_name AS "volumeName",
                  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',n.id,'code',n.node_code,'name',n.name,'type',n.node_type) ORDER BY n.sort_order,n.node_code)
                    FROM edu_knowledge_nodes n WHERE n.textbook_edition_id=e.id AND n.status='active'),'[]'::jsonb) AS nodes
             FROM edu_textbook_editions e JOIN edu_course_version_textbook_editions pin
               ON pin.textbook_edition_id=e.id
             JOIN edu_course_versions v ON v.id=pin.course_version_id AND v.course_id=$2 AND v.organization_id=$1
            WHERE e.status='active' ORDER BY e.subject_name,e.grade_name,e.edition_name`,
          [school.organization_id,id]),
        getPool().query(`SELECT tag_code AS code,tag_type AS type,name FROM edu_taxonomy_tags WHERE status='active' ORDER BY tag_type,name`)
      ]);
      const response=withOwnerResponseHeaders(apiSuccess({items:rows.rows,editions:editions.rows,tags:tags.rows}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    }catch(error){
      console.error('[edu] assessment item list failed',error);
      return ownerApiError('ASSESSMENT_ITEMS_UNAVAILABLE',503,'题目标签数据暂不可用，请确认迁移 011、013 已执行',headers);
    }
  });
}

export async function POST(request:Request,{params}:Params){
  const {id}=await params;
  if(!/^[0-9a-f-]{36}$/i.test(id)) return ownerNotFound(new Headers());
  if(!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    const body=await readJsonBody(request,MAX_COMMAND_BODY_BYTES);
    if(!body.ok) return ownerApiError('INVALID_REQUEST',body.status,body.message,headers);
    const parsed=schema.safeParse(body.value);
    if(!parsed.success) return ownerApiError('INVALID_INPUT',400,'题目、教材知识点或标签格式无效：'+parsed.error.issues.slice(0,5).map(x=>x.message).join('；'),headers);
    try{
      const school=await schoolFor(principal);
      if(!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'需要已验证的学校教师身份',headers);
      const d=parsed.data;
      const client=await getPool().connect();
      try{
        await client.query('BEGIN');
        const course=await client.query(
          `SELECT c.id,c.owner_membership_id,v.id AS version_id
             FROM edu_courses c JOIN edu_course_versions v
               ON v.organization_id=c.organization_id AND v.course_id=c.id
            WHERE c.organization_id=$1 AND c.id=$2 AND v.id=$3
              AND ($4::text='school_admin' OR c.owner_membership_id=$5)
            FOR SHARE OF c,v`,
          [school.organization_id,id,d.courseVersionId,school.role,school.id]);
        if(!course.rows[0]){await client.query('ROLLBACK');return ownerNotFound(headers);}
        const pinned=await client.query(
          `SELECT 1 FROM edu_course_version_textbook_editions
            WHERE organization_id=$1 AND course_version_id=$2 AND textbook_edition_id=$3 LIMIT 1`,
          [school.organization_id,d.courseVersionId,d.textbookEditionId]);
        if(!pinned.rows[0]){await client.query('ROLLBACK');return ownerApiError('TEXTBOOK_VERSION_NOT_PINNED',409,'该课程版本尚未绑定所选教材版本，不能建立正式知识点映射',headers);}
        const nodeIds=d.knowledgeMappings.map(x=>x.nodeId);
        const nodes=await client.query(
          `SELECT id FROM edu_knowledge_nodes
            WHERE textbook_edition_id=$1 AND id=ANY($2::uuid[]) AND status='active'`,
          [d.textbookEditionId,nodeIds]);
        if(nodes.rowCount!==nodeIds.length){await client.query('ROLLBACK');return ownerApiError('INVALID_KNOWLEDGE_NODE',400,'存在不属于该教材版本或已停用的知识点',headers);}
        const typeTag=await client.query(
          `SELECT id FROM edu_taxonomy_tags WHERE tag_code=$1 AND tag_type='question_type' AND status='active'`,
          [d.questionTypeTagCode]);
        if(!typeTag.rows[0]){await client.query('ROLLBACK');return ownerApiError('QUESTION_TYPE_TAG_NOT_FOUND',400,'题型标签不存在，请先维护统一标签字典',headers);}
        const extraTags=d.tags.length?await client.query(
          `SELECT id,tag_code FROM edu_taxonomy_tags WHERE tag_code=ANY($1::text[]) AND status='active'`,[d.tags]):{rows:[] as Array<{id:string;tag_code:string}>};
        if(extraTags.rows.length!==d.tags.length){await client.query('ROLLBACK');return ownerApiError('TAXONOMY_TAG_NOT_FOUND',400,'存在未登记或已停用的统一标签',headers);}
        const fingerprint=createHash('sha256').update(d.stem.normalize('NFKC').replace(/\\s+/g,' ').trim()).digest('hex');
        const itemCode=d.itemCode??'Q-'+createHash('sha256').update([id,d.courseVersionId,d.sceneId,d.questionId].join('|')).digest('hex').slice(0,32);
        const item=await client.query(
          `INSERT INTO edu_assessment_items
             (organization_id,course_id,course_version_id,item_code,source_type,source_reference,
              stem_fingerprint,question_type_tag_id,textbook_edition_id,created_by_membership_id,
              status,scene_id,question_id,stem_text,points,updated_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'teacher_verified',$11,$12,$13,$14,now())
           ON CONFLICT (organization_id,course_version_id,scene_id,question_id)
             WHERE course_version_id IS NOT NULL AND scene_id IS NOT NULL AND question_id IS NOT NULL
           DO UPDATE SET item_code=EXCLUDED.item_code,source_type=EXCLUDED.source_type,
             source_reference=EXCLUDED.source_reference,stem_fingerprint=EXCLUDED.stem_fingerprint,
             question_type_tag_id=EXCLUDED.question_type_tag_id,textbook_edition_id=EXCLUDED.textbook_edition_id,
             status='teacher_verified',stem_text=EXCLUDED.stem_text,points=EXCLUDED.points,updated_at=now()
           RETURNING id`,
          [school.organization_id,id,d.courseVersionId,itemCode,d.sourceType,d.sourceType==='textbook'?'teacher_supplied_textbook':d.sourceType,fingerprint,typeTag.rows[0].id,d.textbookEditionId,school.id,d.sceneId,d.questionId,d.stem,d.points]);
        const itemId=item.rows[0].id as string;
        await client.query('DELETE FROM edu_assessment_item_knowledge WHERE item_id=$1',[itemId]);
        await client.query('DELETE FROM edu_assessment_item_tags WHERE item_id=$1',[itemId]);
        for(const mapping of d.knowledgeMappings){
          await client.query(
            `INSERT INTO edu_assessment_item_knowledge
              (item_id,textbook_edition_id,knowledge_node_id,weight,mapping_source,verification_status,verified_by_membership_id,verified_at)
             VALUES($1,$2,$3,$4,'teacher_verified','verified',$5,now())`,
            [itemId,d.textbookEditionId,mapping.nodeId,mapping.weight,school.id]);
        }
        const tagIds=[typeTag.rows[0].id,...extraTags.rows.map(x=>x.id)];
        for(const tagId of tagIds){
          await client.query(
            `INSERT INTO edu_assessment_item_tags(item_id,tag_id,mapping_source,verification_status)
             VALUES($1,$2,'teacher_verified','verified')`,[itemId,tagId]);
        }
        await client.query('COMMIT');
        const response=withOwnerResponseHeaders(apiSuccess({saved:true,itemId,itemCode,verificationStatus:'teacher_verified'}),headers);
        response.headers.set('Cache-Control','private, no-store');
        return response;
      }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}
      finally{client.release();}
    }catch(error){
      console.error('[edu] assessment item mapping save failed',error);
      return ownerApiError('ASSESSMENT_ITEM_SAVE_FAILED',503,'保存题目知识点映射失败，请检查数据库迁移和目录配置',headers);
    }
  });
}
