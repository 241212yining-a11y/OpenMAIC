import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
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
function isPlatformAdmin(ownerId:string) {
  const allowed=(process.env.EDU_PLATFORM_ADMIN_SUBJECTS??'').split(',').map(x=>x.trim()).filter(Boolean);
  return allowed.length>0 && allowed.includes(ownerId);
}
const schema=z.object({status:z.enum(['active','retired','draft']),reason:z.string().trim().max(500).optional()}).strict();

type Params={params:Promise<{editionId:string}>};
export async function POST(request:Request,{params}:Params) {
  const {editionId}=await params;
  if(!/^[0-9a-f-]{36}$/i.test(editionId)) return ownerNotFound(new Headers());
  if(!sameOriginRequest(request)) return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
  return withRequestOwner(request,async(principal,headers)=>{
    if(principal.kind!=='user'||principal.assurance!=='verified'||!isPlatformAdmin(principal.ownerId))
      return ownerApiError('PLATFORM_ADMIN_REQUIRED',403,'需要平台级目录管理员授权',headers);
    let body:unknown;
    try { body=await request.json(); } catch { return ownerApiError('INVALID_JSON',400,'请求内容不是有效 JSON',headers); }
    const parsed=schema.safeParse(body);
    if(!parsed.success) return ownerApiError('INVALID_INPUT',400,'目录状态或审核说明无效',headers);
    const client=await getPool().connect();
    try {
      await client.query('BEGIN');
      const found=await client.query(
        `SELECT e.id,e.status,s.status AS standard_status
           FROM edu_textbook_editions e
           LEFT JOIN edu_curriculum_standards s ON s.id=e.curriculum_standard_id
          WHERE e.id=$1 FOR UPDATE OF e`,[editionId]);
      const row=found.rows[0] as {id:string;status:string;standard_status:string|null}|undefined;
      if(!row){await client.query('ROLLBACK');return ownerNotFound(headers);}
      if(parsed.data.status==='active' && row.standard_status!==null && row.standard_status!=='active'){
        await client.query('ROLLBACK');
        return ownerApiError('CURRICULUM_STANDARD_NOT_ACTIVE',409,'请先审核并启用该教材版本关联的课程标准',headers);
      }
      const updated=await client.query(
        `UPDATE edu_textbook_editions SET status=$2 WHERE id=$1 RETURNING id,status`,
        [editionId,parsed.data.status]);
      await client.query(
        `INSERT INTO edu_catalog_edition_status_audit(textbook_edition_id,previous_status,new_status,changed_by,reason)
         VALUES($1,$2,$3,$4,$5)`,
        [editionId,row.status,parsed.data.status,principal.ownerId,parsed.data.reason??null]);
      await client.query('COMMIT');
      return withOwnerResponseHeaders(apiSuccess({edition:updated.rows[0]}),headers);
    } catch(error) {
      await client.query('ROLLBACK').catch(()=>undefined);
      console.error('[edu] textbook edition status update failed',error);
      return ownerApiError('CATALOG_STATUS_UPDATE_FAILED',503,'教材版本状态更新失败，请确认迁移 015 已执行',headers);
    } finally { client.release(); }
  });
}
