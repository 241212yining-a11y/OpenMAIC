import 'server-only';

import { Pool } from 'pg';
import { z } from 'zod';
import { apiSuccess } from '@/lib/server/api-response';
import { ownerApiError, ownerNotFound, withOwnerResponseHeaders } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import type { OwnerPrincipal } from '@/lib/server/identity/types';
import { recommendSpacedPractice } from '@/lib/server/edu/spaced-practice';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

declare global { var __openmaicEduPool: Pool | undefined; }
function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  globalThis.__openmaicEduPool ??= new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
  return globalThis.__openmaicEduPool;
}
type School = { id: string; organization_id: string; role: 'teacher' | 'school_admin' };
async function schoolFor(principal: OwnerPrincipal): Promise<School | null> {
  if (principal.kind !== 'user' || principal.assurance !== 'verified') return null;
  const result = await getPool().query<School>(
    `SELECT m.id,m.organization_id,m.role FROM edu_memberships m
      JOIN edu_organizations o ON o.id=m.organization_id AND o.status='active'
      WHERE m.upstream_user_id=$1 AND m.status='active' AND m.role IN ('teacher','school_admin')
      ORDER BY m.created_at LIMIT 2`,
    [principal.ownerId],
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}
const querySchema = z.object({
  classId: z.string().uuid(),
  textbookEditionId: z.string().uuid(),
  studentMembershipId: z.string().uuid(),
});

export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return ownerApiError('INVALID_QUERY',400,'班级、教材版本或学生参数无效',new Headers());
  const { classId,textbookEditionId,studentMembershipId } = parsed.data;
  return withRequestOwner(request,async(principal,headers)=>{
    try {
      const school = await schoolFor(principal);
      if (!school) return ownerApiError('TEACHER_ACCESS_REQUIRED',403,'当前账号尚未绑定唯一且有效的学校教师身份',headers);
      const pool = getPool();
      const access = await pool.query(
        `SELECT c.id FROM edu_classes c
          WHERE c.organization_id=$1 AND c.id=$2 AND c.status='active'
            AND ($3::text='school_admin' OR EXISTS (
              SELECT 1 FROM edu_class_members cm WHERE cm.organization_id=c.organization_id
                AND cm.class_id=c.id AND cm.membership_id=$4 AND cm.member_type='teacher'))
          LIMIT 1`,
        [school.organization_id,classId,school.role,school.id],
      );
      if (!access.rows[0]) return ownerNotFound(headers);

      const student = await pool.query(
        `SELECT m.id,m.display_name AS "studentName"
           FROM edu_class_members cm
           JOIN edu_memberships m ON m.organization_id=cm.organization_id AND m.id=cm.membership_id
          WHERE cm.organization_id=$1 AND cm.class_id=$2 AND cm.membership_id=$3
            AND cm.member_type='student' AND m.role='student' AND m.status='active'
            AND m.identity_source IN ('school_sso','school_sis','school_managed')
            AND m.identity_issuer IS NOT NULL AND m.identity_subject IS NOT NULL
            AND m.identity_verified_at IS NOT NULL
          LIMIT 1`,
        [school.organization_id,classId,studentMembershipId],
      );
      if (!student.rows[0]) return ownerNotFound(headers);

      const edition = await pool.query(
        `SELECT e.id,e.subject_name AS "subjectName",e.grade_name AS "gradeName",
                e.edition_name AS "editionName",e.publisher_name AS "publisherName",
                e.textbook_name AS "textbookName",e.volume_name AS "volumeName"
           FROM edu_textbook_editions e
          WHERE e.id=$1 AND e.status='active'
            AND EXISTS (
              SELECT 1 FROM edu_class_courses cc
              JOIN edu_class_course_publications pub
                ON pub.organization_id=cc.organization_id AND pub.class_id=cc.class_id AND pub.course_id=cc.course_id
              JOIN edu_courses c ON c.organization_id=cc.organization_id AND c.id=cc.course_id
              JOIN LATERAL (
                SELECT v.id FROM edu_course_versions v
                 WHERE v.organization_id=c.organization_id AND v.course_id=c.id
                 ORDER BY v.version_number DESC LIMIT 1
              ) latest ON true
              JOIN edu_course_version_textbook_editions b
                ON b.organization_id=cc.organization_id AND b.course_version_id=latest.id
               AND b.textbook_edition_id=e.id
              WHERE cc.organization_id=$2 AND cc.class_id=$3
            )`,
        [textbookEditionId,school.organization_id,classId],
      );
      if (!edition.rows[0]) return ownerApiError('TEXTBOOK_EDITION_NOT_FOUND',404,'教材版本不存在、未启用或未绑定到班级已发布课程',headers);

      const [nodes,prerequisites,latestEvidence,scoreHistory,summary] = await Promise.all([
        pool.query(
          `SELECT n.id,n.node_code AS "nodeCode",n.parent_node_id AS "parentNodeId",
                  n.node_type AS "nodeType",n.name,n.sort_order AS "sortOrder",
                  COUNT(e.id)::int AS "evidenceCount",
                  COUNT(e.id) FILTER (WHERE e.is_correct IS NOT NULL)::int AS "answeredCount",
                  COUNT(e.id) FILTER (WHERE e.earned_score IS NOT NULL AND e.total_score>0)::int AS "scoredCount",
                  ROUND(AVG(CASE WHEN e.is_correct IS TRUE THEN 1.0
                                 WHEN e.is_correct IS FALSE THEN 0.0 ELSE NULL END)*100,1) AS "correctRate",
                  ROUND(AVG(e.earned_score / NULLIF(e.total_score,0))
                    FILTER (WHERE e.earned_score IS NOT NULL AND e.total_score>0)*100,1) AS "scoreRate",
                  MAX(e.occurred_at) AS "lastEvidenceAt"
             FROM edu_knowledge_nodes n
             LEFT JOIN edu_learning_evidence e
               ON e.textbook_edition_id=n.textbook_edition_id AND e.knowledge_node_id=n.id
              AND e.organization_id=$1 AND e.class_id=$2 AND e.student_membership_id=$3
              AND e.evidence_status='teacher_verified'
            WHERE n.textbook_edition_id=$4 AND n.status='active'
            GROUP BY n.id
            ORDER BY n.sort_order,n.node_code`,
          [school.organization_id,classId,studentMembershipId,textbookEditionId],
        ),
        pool.query(
          `SELECT r.from_node_id AS "prerequisiteNodeId",r.to_node_id AS "targetNodeId",
                  source.node_code AS "prerequisiteCode",source.name AS "prerequisiteName",
                  target.node_code AS "targetCode",target.name AS "targetName"
             FROM edu_knowledge_node_relations r
             JOIN edu_knowledge_nodes source
               ON source.textbook_edition_id=r.textbook_edition_id AND source.id=r.from_node_id
             JOIN edu_knowledge_nodes target
               ON target.textbook_edition_id=r.textbook_edition_id AND target.id=r.to_node_id
            WHERE r.textbook_edition_id=$1 AND r.relation_type='prerequisite'
            ORDER BY source.sort_order,target.sort_order`,
          [textbookEditionId],
        ),
        pool.query(
          `WITH ranked AS (
             SELECT knowledge_node_id,occurred_at,is_correct,earned_score,total_score,
                    COUNT(*) OVER(PARTITION BY knowledge_node_id)::int AS "verifiedEvidenceCount",
                    ROW_NUMBER() OVER(PARTITION BY knowledge_node_id ORDER BY occurred_at DESC,id DESC) AS rn
               FROM edu_learning_evidence
              WHERE organization_id=$1 AND class_id=$2 AND student_membership_id=$3
                AND textbook_edition_id=$4 AND evidence_status='teacher_verified'
           )
           SELECT knowledge_node_id AS "nodeId",occurred_at AS "lastEvidenceAt",
                  is_correct AS "lastIsCorrect",earned_score AS "lastEarnedScore",
                  total_score AS "lastTotalScore","verifiedEvidenceCount",rn
             FROM ranked WHERE rn<=2
            ORDER BY knowledge_node_id,rn`,
          [school.organization_id,classId,studentMembershipId,textbookEditionId],
        ),
        pool.query(
          `WITH ranked_scores AS (
             SELECT knowledge_node_id,earned_score,total_score,
                    ROW_NUMBER() OVER(PARTITION BY knowledge_node_id ORDER BY occurred_at DESC,id DESC) AS rn
               FROM edu_learning_evidence
              WHERE organization_id=$1 AND class_id=$2 AND student_membership_id=$3
                AND textbook_edition_id=$4 AND evidence_status='teacher_verified'
                AND earned_score IS NOT NULL AND total_score>0
           )
           SELECT knowledge_node_id AS "nodeId",earned_score AS "earnedScore",
                  total_score AS "totalScore",rn
             FROM ranked_scores WHERE rn<=2
            ORDER BY knowledge_node_id,rn`,
          [school.organization_id,classId,studentMembershipId,textbookEditionId],
        ),
        pool.query(
          `SELECT COUNT(*)::int AS "verifiedEvidenceCount",
                  COUNT(*) FILTER (WHERE is_correct IS NOT NULL)::int AS "answeredCount",
                  COUNT(DISTINCT knowledge_node_id)::int AS "nodesWithEvidence",
                  MAX(occurred_at) AS "lastActivityAt"
             FROM edu_learning_evidence
            WHERE organization_id=$1 AND class_id=$2 AND student_membership_id=$3
              AND textbook_edition_id=$4 AND evidence_status='teacher_verified'`,
          [school.organization_id,classId,studentMembershipId,textbookEditionId],
        ),
      ]);

      const nodeRows = nodes.rows as Array<Record<string,unknown> & {
        id:string; name:string; nodeCode:string; evidenceCount:number; answeredCount:number;
        scoredCount:number; correctRate:string|null; scoreRate:string|null;
      }>;
      const evidenceByNode = new Map(nodeRows.map(node=>[node.id,node]));
      const prerequisiteGaps = prerequisites.rows
        .filter(edge => Number(evidenceByNode.get(edge.prerequisiteNodeId)?.evidenceCount ?? 0)===0
          && Number(evidenceByNode.get(edge.targetNodeId)?.evidenceCount ?? 0)>0)
        .map(edge=>({
          nodeId:edge.prerequisiteNodeId,
          nodeCode:edge.prerequisiteCode,
          nodeName:edge.prerequisiteName,
          targetNodeName:edge.targetName,
          reason:'该前置知识点目前没有教师确认的学习证据；这表示尚未观察到证据，不代表学生没有掌握。',
        }));
      const evidenceHistoryByNode = new Map<string,Array<Record<string,unknown>>>();
      for (const row of latestEvidence.rows as Array<Record<string,unknown> & {nodeId:string}>) {
        const history=evidenceHistoryByNode.get(row.nodeId)??[];
        history.push(row);
        evidenceHistoryByNode.set(row.nodeId,history);
      }
      const scoreHistoryByNode = new Map<string,Array<Record<string,unknown>>>();
      for (const row of scoreHistory.rows as Array<Record<string,unknown> & {nodeId:string}>) {
        const history=scoreHistoryByNode.get(row.nodeId)??[];
        history.push(row);
        scoreHistoryByNode.set(row.nodeId,history);
      }
      const latestByNode = new Map<string,Record<string,unknown>>(
        [...evidenceHistoryByNode.entries()].map(([nodeId,history])=>[nodeId,history[0]]),
      );
      // Schedule and trend are derived from append-only, teacher-verified evidence.
      // Student task completion and review acceptance are deliberately not inputs.
      const reviewSchedule = nodeRows.flatMap(node=>{
        const history=evidenceHistoryByNode.get(node.id)??[];
        const latest=history[0];
        if(!latest)return [];
        const recommendation=recommendSpacedPractice({
          isCorrect:typeof latest.lastIsCorrect==='boolean'?latest.lastIsCorrect:null,
          earnedScore:latest.lastEarnedScore===null?null:Number(latest.lastEarnedScore),
          totalScore:latest.lastTotalScore===null?null:Number(latest.lastTotalScore),
        });
        const scoreRate=(row:Record<string,unknown>|undefined)=>{
          if(!row||row.lastEarnedScore===null||row.lastTotalScore===null)return null;
          const earned=Number(row.lastEarnedScore),total=Number(row.lastTotalScore);
          return Number.isFinite(earned)&&Number.isFinite(total)&&total>0?earned/total*100:null;
        };
        const scoredHistory=scoreHistoryByNode.get(node.id)??[];
        const latestScored=scoredHistory[0];
        const previousScored=scoredHistory[1];
        const latestRate=latestScored
          ?Number(latestScored.earnedScore)/Number(latestScored.totalScore)*100:null;
        const previousRate=previousScored
          ?Number(previousScored.earnedScore)/Number(previousScored.totalScore)*100:null;
        const delta=latestRate!==null&&previousRate!==null?Math.round((latestRate-previousRate)*10)/10:null;
        const intervalDays=recommendation?.intervalDays??null;
        const lastAt=new Date(String(latest.lastEvidenceAt));
        const nextAt=intervalDays!==null&&Number.isFinite(lastAt.getTime())
          ?new Date(lastAt.getTime()+intervalDays*24*60*60*1000).toISOString():null;
        return [{
          nodeId:node.id,nodeCode:node.nodeCode,nodeName:node.name,
          verifiedEvidenceCount:Number(latest.verifiedEvidenceCount??history.length),
          lastEvidenceAt:latest.lastEvidenceAt,nextReviewAt:nextAt,intervalDays,
          latestScoreRate:latestRate===null?null:Math.round(latestRate*10)/10,
          previousScoreRate:previousRate===null?null:Math.round(previousRate*10)/10,
          scoreRateDelta:delta,
          latestIsCorrect:latest.lastIsCorrect,
          rationale:recommendation?.rationale??'最近一条教师确认记录没有正确性或有效得分结果，暂不计算复习日期。',
        }];
      }).sort((a,b)=>{
        if(a.nextReviewAt===null)return 1;
        if(b.nextReviewAt===null)return -1;
        return a.nextReviewAt.localeCompare(b.nextReviewAt);
      });
      const spacedPracticeCandidates = reviewSchedule
        .filter(item=>item.intervalDays!==null)
        .map(item=>({
          nodeId:item.nodeId,nodeCode:item.nodeCode,nodeName:item.nodeName,
          intervalDays:item.intervalDays!,lastEvidenceAt:item.lastEvidenceAt,
          latestScoreRate:item.latestScoreRate,latestIsCorrect:item.latestIsCorrect,
          rationale:item.rationale,
        }))
        .sort((a,b)=>a.intervalDays-b.intervalDays);
      const reviewCandidates = nodeRows
        .filter(node=>node.scoreRate!==null && Number(node.scoredCount)>0)
        .sort((a,b)=>Number(a.scoreRate)-Number(b.scoreRate))
        .slice(0,10)
        .map(node=>({
          nodeId:node.id,nodeCode:node.nodeCode,nodeName:node.name,
          scoreRate:node.scoreRate,scoredCount:node.scoredCount,answeredCount:node.answeredCount,
          sampleNote:Number(node.scoredCount)<3?'样本较少，建议结合课堂观察判断。':'按教师确认的得分率排序，仅作复习候选，不构成掌握结论。',
        }));

      const recommendedSequence: Array<{nodeId:string;nodeCode:string;nodeName:string;stepType:'prerequisite_check'|'review_candidate';reason:string;scoreRate?:string|null}> = [];
      const sequenceNodeIds = new Set<string>();
      for (const candidate of reviewCandidates) {
        for (const edge of prerequisites.rows.filter(item => item.targetNodeId === candidate.nodeId)) {
          if (Number(evidenceByNode.get(edge.prerequisiteNodeId)?.evidenceCount ?? 0) > 0) continue;
          if (sequenceNodeIds.has(edge.prerequisiteNodeId)) continue;
          sequenceNodeIds.add(edge.prerequisiteNodeId);
          recommendedSequence.push({
            nodeId:edge.prerequisiteNodeId,nodeCode:edge.prerequisiteCode,nodeName:edge.prerequisiteName,
            stepType:'prerequisite_check',
            reason:`先通过课堂提问、短测或观察补充“${edge.prerequisiteName}”的学习证据，再进入“${candidate.nodeName}”。当前无证据不代表未掌握。`,
          });
        }
        if (!sequenceNodeIds.has(candidate.nodeId)) {
          sequenceNodeIds.add(candidate.nodeId);
          recommendedSequence.push({
            nodeId:candidate.nodeId,nodeCode:candidate.nodeCode,nodeName:candidate.nodeName,
            stepType:'review_candidate',scoreRate:candidate.scoreRate,
            reason:'按教师确认的有效得分率列为复习候选，具体教学活动由教师决定。',
          });
        }
      }

      const response=withOwnerResponseHeaders(apiSuccess({
        student:student.rows[0],
        textbookEdition:edition.rows[0],
        nodes:nodeRows,
        prerequisiteGaps,
        reviewCandidates,
        spacedPracticeCandidates,
        reviewSchedule,
        recommendedSequence,
        summary:summary.rows[0],
        methodology:{
          evidence:'仅使用当前学校、班级、学生、教材版本范围内的 teacher_verified 学习证据。',
          noEvidence:'没有证据表示尚未观察到已确认学习表现，不等于答错或未掌握。',
          path:'先修缺口仅表示前置节点无教师确认学习证据、目标节点已有证据；不是诊断性结论。',
          review:'复习候选按有效得分率从低到高排序；不设置未经教师确认的掌握率阈值。',
          spacedPractice:'复习日期按最近一条 teacher_verified 证据及固定间隔规则计算；证据次数和前后得分变化仅用于教师观察。日期为证据时间加间隔天数，不代表任务已发布或学生已完成。学生自评、任务提交和任务审核状态不参与计算。',
        },
      }),headers);
      response.headers.set('Cache-Control','private, no-store');
      return response;
    } catch(error) {
      console.error('[edu] student knowledge path failed',error);
      return ownerApiError('EDU_STUDENT_KNOWLEDGE_UNAVAILABLE',503,'无法读取学生知识图谱学情，请确认迁移 011、013、014 已执行',headers);
    }
  });
}
