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
function getPool(){
 const connectionString=process.env.DATABASE_URL?.trim();
 if(!connectionString)throw new Error('DATABASE_URL is not configured');
 globalThis.__openmaicEduPool??=new Pool({connectionString,max:5,idleTimeoutMillis:30_000,connectionTimeoutMillis:5_000,ssl:process.env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:undefined});
 return globalThis.__openmaicEduPool;
}
function isPlatformAdmin(ownerId:string){
 const allowed=(process.env.EDU_PLATFORM_ADMIN_SUBJECTS??'').split(',').map(x=>x.trim()).filter(Boolean);
 return allowed.length>0&&allowed.includes(ownerId);
}
const schema=z.object({status:z.enum(['active','retired','draft']),reason:z.string().trim().max(500).optional()}).strict();
type Params={params:Promise<{standardId:string}>};
export async function POST(request:Request,{params}:Params){
 const {standardId}=await params;
 if(!/^[0-9a-f-]{36}$/i.test(standardId))return ownerNotFound(new Headers());
 if(!sameOriginRequest(request))return ownerApiError('ORIGIN_CHECK_FAILED',403,'请求来源校验失败',new Headers());
 return withRequestOwner(request,async(principal,headers)=>{
  if(principal.kind!=='user'||principal.assurance!=='verified'||!isPlatformAdmin(principal.ownerId))
   return ownerApiError('PLATFORM_ADMIN_REQUIRED',403,'需要平台级目录管理员授权',headers);
  let body:unknown;try{body=await request.json();}catch{return ownerApiError('INVALID_JSON',400,'请求内容不是有效 JSON',headers);}
  const parsed=schema.safeParse(body);if(!parsed.success)return ownerApiError('INVALID_INPUT',400,'课程标准状态无效',headers);
  const client=await getPool().connect();
  try{
   await client.query('BEGIN');
   const found=await client.query('SELECT id,status FROM edu_curriculum_standards WHERE id=$1 FOR UPDATE',[standardId]);
   const row=found.rows[0] as {id:string;status:string}|undefined;
   if(!row){await client.query('ROLLBACK');return ownerNotFound(headers);}
   await client.query('UPDATE edu_curriculum_standards SET status=$2 WHERE id=$1',[standardId,parsed.data.status]);
   await client.query(`INSERT INTO edu_curriculum_standard_status_audit(curriculum_standard_id,previous_status,new_status,changed_by,reason)
    VALUES($1,$2,$3,$4,$5)`,[standardId,row.status,parsed.data.status,principal.ownerId,parsed.data.reason??null]);
   await client.query('COMMIT');
   return withOwnerResponseHeaders(apiSuccess({id:standardId,status:parsed.data.status}),headers);
  }catch(error){
   await client.query('ROLLBACK').catch(()=>undefined);
   console.error('[edu] curriculum standard status update failed',error);
   return ownerApiError('CURRICULUM_STANDARD_STATUS_UPDATE_FAILED',503,'课程标准状态更新失败，请确认迁移 016 已执行',headers);
  }finally{client.release();}
 });
}
