import 'server-only';

import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { sameOriginRequest } from '@/lib/server/edu/managed-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

declare global { var __openmaicEduPool: Pool | undefined; }
function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
  return globalThis.__openmaicEduPool;
}

const nodeSchema = z.object({
  editionCode: z.string().trim().min(1).max(80),
  code: z.string().trim().min(1).max(120),
  parentCode: z.string().trim().max(120).nullable().optional(),
  type: z.enum(['unit','chapter','section','knowledge_point','skill','competency']),
  name: z.string().trim().min(1).max(300),
  description: z.string().max(4000).optional().default(''),
  objectives: z.array(z.string().trim().min(1).max(500)).max(30).optional().default([]),
  difficulty: z.number().int().min(1).max(5).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100000).optional().default(0),
  sourceReference: z.string().max(500).optional().default(''),
});
const relationSchema = z.object({
  editionCode: z.string().trim().min(1).max(80),
  fromCode: z.string().trim().min(1).max(120),
  toCode: z.string().trim().min(1).max(120),
  type: z.enum(['prerequisite','related','extends','contains']),
});
const payloadSchema = z.object({
  sourceName: z.string().trim().min(1).max(200),
  sourceVersion: z.string().trim().min(1).max(100),
  standards: z.array(z.object({ code:z.string().trim().min(1).max(100), name:z.string().trim().min(1).max(300), version:z.string().trim().min(1).max(100), sourceName:z.string().max(200).optional() })).max(20).default([]),
  editions: z.array(z.object({
    code:z.string().trim().min(1).max(80), standardCode:z.string().max(100).optional(),
    subjectCode:z.string().trim().min(1).max(50), subjectName:z.string().trim().min(1).max(100),
    gradeCode:z.string().trim().min(1).max(50), gradeName:z.string().trim().min(1).max(100),
    academicStage:z.enum(['primary','junior_secondary','senior_secondary']),
    editionCode:z.string().trim().min(1).max(80), editionName:z.string().trim().min(1).max(150),
    publisherCode:z.string().trim().min(1).max(80), publisherName:z.string().trim().min(1).max(150),
    textbookName:z.string().trim().min(1).max(200), volumeCode:z.string().max(80).optional().default(''),
    volumeName:z.string().max(100).optional().default(''),
  })).min(1).max(200),
  nodes: z.array(nodeSchema).max(30000).default([]),
  relations: z.array(relationSchema).max(100000).default([]),
  tags: z.array(z.object({
    code:z.string().trim().min(1).max(120), type:z.enum(['knowledge_point','question_type','ability','difficulty','cognitive_level','error_type','teaching_activity','assessment_method']),
    name:z.string().trim().min(1).max(150), description:z.string().max(1000).optional().default(''),
  })).max(5000).default([]),
}).strict();

type CatalogPayload = z.infer<typeof payloadSchema>;
function isPlatformAdmin(principal: OwnerPrincipal) {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return false;
  const allowed = (process.env.EDU_PLATFORM_ADMIN_SUBJECTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return allowed.length > 0 && allowed.includes(principal.ownerId);
}
function validateGraph(data: CatalogPayload) {
  const issues: string[] = [];
  const editions = new Set(data.editions.map((e) => e.code));
  if (editions.size !== data.editions.length) issues.push('教材版本 code 重复');
  const standards = new Set(data.standards.map((s) => s.code));
  if (standards.size !== data.standards.length) issues.push('课程标准 code 重复');
  for (const edition of data.editions) if (edition.standardCode && !standards.has(edition.standardCode)) issues.push(`教材版本 ${edition.code} 引用了不存在的课程标准 ${edition.standardCode}`);
  const seen = new Set<string>();
  for (const node of data.nodes) {
    if (!editions.has(node.editionCode)) { issues.push(`知识节点 ${node.code} 引用了不存在的教材版本 ${node.editionCode}`); continue; }
    const key = node.editionCode + ':' + node.code;
    if (seen.has(key)) issues.push(`知识节点编码重复：${key}`);
    if (node.parentCode && !seen.has(node.editionCode + ':' + node.parentCode)) issues.push(`节点 ${key} 的父节点 ${node.parentCode} 未在文件中先行定义`);
    seen.add(key);
  }
  const nodeKeys = new Set(data.nodes.map((n) => n.editionCode + ':' + n.code));
  const relationKeys = new Set<string>();
  for (const edge of data.relations) {
    const from = edge.editionCode + ':' + edge.fromCode;
    const to = edge.editionCode + ':' + edge.toCode;
    const key = from + ':' + edge.type + ':' + to;
    if (!editions.has(edge.editionCode) || !nodeKeys.has(from) || !nodeKeys.has(to)) {
      issues.push(`关系边 ${key} 引用了不存在的教材版本或知识节点`);
    }
    if (edge.fromCode === edge.toCode) issues.push(`关系边不能连接自身：${key}`);
    if (relationKeys.has(key)) issues.push(`关系边重复：${key}`);
    relationKeys.add(key);
  }
  const tagCodes = new Set(data.tags.map((t) => t.code));
  if (tagCodes.size !== data.tags.length) issues.push('标签 code 重复');
  return issues;
}

export async function GET(request: Request) {
  return withRequestOwner(request, async (principal, headers) => {
    if (!isPlatformAdmin(principal)) return ownerApiError('PLATFORM_ADMIN_REQUIRED',403,'需要平台级目录管理员授权',headers);
    try {
      const pool=getPool();
      const [standards,editions,tags,batches]=await Promise.all([
        pool.query(`SELECT id,code,name,version,status FROM edu_curriculum_standards ORDER BY created_at DESC LIMIT 200`),
        pool.query(`SELECT id,subject_name AS "subjectName",grade_name AS "gradeName",edition_name AS "editionName",publisher_name AS "publisherName",textbook_name AS "textbookName",volume_name AS "volumeName",status,created_at AS "createdAt" FROM edu_textbook_editions ORDER BY created_at DESC LIMIT 500`),
        pool.query(`SELECT id,tag_code AS code,tag_type AS type,name,description,status FROM edu_taxonomy_tags ORDER BY tag_type,tag_code LIMIT 1000`),
        pool.query(`SELECT id,source_name AS "sourceName",source_version AS "sourceVersion",status,standards_count AS "standardsCount",editions_count AS "editionsCount",nodes_count AS "nodesCount",tags_count AS "tagsCount",COALESCE((summary->>'relationCount')::int,0) AS "relationCount",created_at AS "createdAt" FROM edu_catalog_import_batches ORDER BY created_at DESC LIMIT 30`),
      ]);
      const response=withOwnerResponseHeaders(apiSuccess({standards:standards.rows,editions:editions.rows,tags:tags.rows,batches:batches.rows}),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch(error) {
      console.error('[edu] catalog admin read failed',error);
      return ownerApiError('CATALOG_ADMIN_UNAVAILABLE',503,'目录管理暂不可用，请确认迁移 011、012 已执行',headers);
    }
  });
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) return Response.json({ error: '请求来源校验失败' }, { status: 403 });
  return withRequestOwner(request, async (principal, headers) => {
    if (!isPlatformAdmin(principal)) return ownerApiError('PLATFORM_ADMIN_REQUIRED',403,'需要平台级目录管理员授权',headers);
    const reader=request.body?.getReader();
    if (!reader) return ownerApiError('INVALID_BODY',400,'导入文件为空',headers);
    const chunks: Uint8Array[]=[];
    let byteLength=0;
    try {
      while (true) {
        const part=await reader.read();
        if (part.done) break;
        byteLength+=part.value.byteLength;
        if (byteLength > 5 * 1024 * 1024) {
          await reader.cancel();
          return ownerApiError('PAYLOAD_TOO_LARGE',413,'目录文件不能超过 5 MB',headers);
        }
        chunks.push(part.value);
      }
    } catch { return ownerApiError('INVALID_BODY',400,'无法读取导入文件',headers); }
    const bytes=new Uint8Array(byteLength);
    let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.byteLength; }
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    let input: unknown;
    try { input=JSON.parse(raw); } catch { return ownerApiError('INVALID_JSON',400,'导入文件不是有效 JSON',headers); }
    const parsed=payloadSchema.safeParse(input);
    if (!parsed.success) return ownerApiError('INVALID_CATALOG_FORMAT',400,'目录格式不正确：'+parsed.error.issues.slice(0,8).map((i)=>i.path.join('.')+' '+i.message).join('；'),headers);
    const data=parsed.data;
    const issues=validateGraph(data);
    if (issues.length) return withOwnerResponseHeaders(apiSuccess({valid:false,issues:issues.slice(0,100),issueCount:issues.length}),headers);
    const digest=createHash('sha256').update(raw).digest('hex');
    if (new URL(request.url).searchParams.get('validateOnly') === '1') {
      return withOwnerResponseHeaders(apiSuccess({valid:true,preview:true,digest,counts:{standards:data.standards.length,editions:data.editions.length,nodes:data.nodes.length,relations:data.relations.length,tags:data.tags.length},message:'结构校验通过。此步骤未写入数据库；确认后再次提交即可导入。'}),headers);
    }
    const client=await getPool().connect();
    try {
      await client.query('BEGIN');
      const existing=await client.query('SELECT id,status FROM edu_catalog_import_batches WHERE payload_sha256=$1',[digest]);
      if (existing.rows[0]) {
        await client.query('ROLLBACK');
        return withOwnerResponseHeaders(apiSuccess({valid:true,duplicate:true,batch:existing.rows[0],message:'该文件已成功导入，无需重复写入。'}),headers);
      }
      const standardIds=new Map<string,string>();
      for (const s of data.standards) {
        const r=await client.query(`INSERT INTO edu_curriculum_standards(code,name,version,source_name,source_version,status)
          VALUES($1,$2,$3,$4,$5,'draft') ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,version=EXCLUDED.version,source_name=EXCLUDED.source_name,source_version=EXCLUDED.source_version
          RETURNING id`,[s.code,s.name,s.version,s.sourceName ?? data.sourceName,data.sourceVersion]);
        standardIds.set(s.code,r.rows[0].id);
      }
      const editionIds=new Map<string,string>();
      for (const e of data.editions) {
        const r=await client.query(`INSERT INTO edu_textbook_editions(curriculum_standard_id,subject_code,subject_name,grade_code,grade_name,edition_code,edition_name,publisher_code,publisher_name,textbook_name,volume_code,volume_name,academic_stage,source_version,status)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'draft')
          ON CONFLICT(subject_code,grade_code,edition_code,publisher_code,textbook_name,volume_code)
          DO UPDATE SET curriculum_standard_id=COALESCE(EXCLUDED.curriculum_standard_id,edu_textbook_editions.curriculum_standard_id),subject_name=EXCLUDED.subject_name,grade_name=EXCLUDED.grade_name,edition_name=EXCLUDED.edition_name,publisher_name=EXCLUDED.publisher_name,volume_name=EXCLUDED.volume_name,academic_stage=EXCLUDED.academic_stage,source_version=EXCLUDED.source_version
          RETURNING id`,[e.standardCode?standardIds.get(e.standardCode) ?? null:null,e.subjectCode,e.subjectName,e.gradeCode,e.gradeName,e.editionCode,e.editionName,e.publisherCode,e.publisherName,e.textbookName,e.volumeCode,e.volumeName,e.academicStage,data.sourceVersion]);
        editionIds.set(e.code,r.rows[0].id);
      }
      const nodeIds=new Map<string,string>();
      for (const n of data.nodes) {
        const editionId=editionIds.get(n.editionCode)!;
        const parentId=n.parentCode?nodeIds.get(n.editionCode+':'+n.parentCode) ?? null:null;
        const r=await client.query(`INSERT INTO edu_knowledge_nodes(textbook_edition_id,node_code,parent_node_id,node_type,name,description,learning_objectives,difficulty_level,sort_order,source_reference,status)
          VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,'active')
          ON CONFLICT(textbook_edition_id,node_code) DO UPDATE SET parent_node_id=EXCLUDED.parent_node_id,node_type=EXCLUDED.node_type,name=EXCLUDED.name,description=EXCLUDED.description,learning_objectives=EXCLUDED.learning_objectives,difficulty_level=EXCLUDED.difficulty_level,sort_order=EXCLUDED.sort_order,source_reference=EXCLUDED.source_reference,status='active'
          RETURNING id`,[editionId,n.code,parentId,n.type,n.name,n.description,JSON.stringify(n.objectives),n.difficulty ?? null,n.sortOrder,n.sourceReference]);
        nodeIds.set(n.editionCode+':'+n.code,r.rows[0].id);
      }
      for (const edge of data.relations) {
        const editionId = editionIds.get(edge.editionCode)!;
        const fromNodeId = nodeIds.get(edge.editionCode + ':' + edge.fromCode)!;
        const toNodeId = nodeIds.get(edge.editionCode + ':' + edge.toCode)!;
        await client.query(`INSERT INTO edu_knowledge_node_relations(textbook_edition_id,from_node_id,to_node_id,relation_type)
          VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [editionId,fromNodeId,toNodeId,edge.type]);
      }
      for (const t of data.tags) {
        const existingTag=await client.query('SELECT tag_type FROM edu_taxonomy_tags WHERE tag_code=$1 FOR UPDATE',[t.code]);
        if (existingTag.rows[0] && existingTag.rows[0].tag_type !== t.type) throw new Error('TAG_TYPE_CONFLICT:'+t.code);
        await client.query(`INSERT INTO edu_taxonomy_tags(tag_code,tag_type,name,description,status) VALUES($1,$2,$3,$4,'active')
          ON CONFLICT(tag_code) DO UPDATE SET name=EXCLUDED.name,description=EXCLUDED.description,status='active'`,[t.code,t.type,t.name,t.description]);
      }
      const batch=await client.query(`INSERT INTO edu_catalog_import_batches(initiated_by,source_name,source_version,payload_sha256,status,standards_count,editions_count,nodes_count,tags_count,summary)
        VALUES($1,$2,$3,$4,'completed',$5,$6,$7,$8,$9::jsonb) RETURNING id,created_at AS "createdAt"`,
        [principal.ownerId,data.sourceName,data.sourceVersion,digest,data.standards.length,data.editions.length,data.nodes.length,data.tags.length,JSON.stringify({editionCodes:data.editions.map(e=>e.code),nodeCount:data.nodes.length,relationCount:data.relations.length})]);
      await client.query('COMMIT');
      return withOwnerResponseHeaders(apiSuccess({valid:true,duplicate:false,batch:batch.rows[0],counts:{standards:data.standards.length,editions:data.editions.length,nodes:data.nodes.length,relations:data.relations.length,tags:data.tags.length}}),headers);
    } catch(error) {
      await client.query('ROLLBACK');
      console.error('[edu] catalog import failed',error);
      return ownerApiError('CATALOG_IMPORT_FAILED',409,'目录导入失败，数据库事务已回滚。请检查编码冲突和迁移状态。',headers);
    } finally { client.release(); }
  });
}
