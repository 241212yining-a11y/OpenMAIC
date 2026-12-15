'use client';

import { useEffect,useState } from 'react';

type Course={id:string;title:string;subject:string;grade:string;latestVersion:number|null};
type Version={id:string;versionNumber:number;outline:{sections?:Array<{title:string}>}};
type Node={id:string;code:string;name:string;type:string};
type Edition={id:string;courseVersionId:string|null;versionNumber:number|null;subjectName:string;gradeName:string;editionName:string;publisherName:string;textbookName:string;volumeName:string;nodes:Node[]};
type Tag={code:string;type:string;name:string};
type Catalog={items:Array<{id:string;itemCode:string;sceneId:string;questionId:string;stem:string;status:string;knowledgeMappings:Array<{nodeId:string;nodeName:string;weight:number;verificationStatus:string}>}>;editions:Edition[];tags:Tag[]};

export function TeacherAssessmentTaxonomy(){
 const [courses,setCourses]=useState<Course[]>([]);
 const [courseId,setCourseId]=useState('');
 const [versions,setVersions]=useState<Version[]>([]);
 const [versionId,setVersionId]=useState('');
 const [catalog,setCatalog]=useState<Catalog|null>(null);
 const [editionId,setEditionId]=useState('');
 const [boundEditionId,setBoundEditionId]=useState('');
 const [bindingBusy,setBindingBusy]=useState(false);
 const [sceneId,setSceneId]=useState('');
 const [questionId,setQuestionId]=useState('');
 const [stem,setStem]=useState('');
 const [points,setPoints]=useState('1');
 const [questionType,setQuestionType]=useState('');
 const [nodeId,setNodeId]=useState('');
 const [extraTags,setExtraTags]=useState('');
 const [busy,setBusy]=useState(false);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');

 useEffect(()=>{void (async()=>{try{const r=await fetch('/api/edu/courses',{cache:'no-store'});const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取课程失败');const rows=(p.data?.courses??p.courses??[]) as Course[];setCourses(rows);if(rows[0])setCourseId(rows[0].id);}catch(e){setError(e instanceof Error?e.message:'读取课程失败');}})();},[]);
 useEffect(()=>{if(!courseId)return;void (async()=>{setLoading(true);setError('');setCatalog(null);setVersions([]);setVersionId('');try{const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/versions',{cache:'no-store'});const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取课程版本失败');const rows=(p.data?.versions??p.versions??[]) as Version[];setVersions(rows);if(rows[0])setVersionId(rows[0].id);}catch(e){setError(e instanceof Error?e.message:'读取课程版本失败');}finally{setLoading(false);}})();},[courseId]);
 useEffect(()=>{if(!courseId)return;void (async()=>{try{const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/assessment-items',{cache:'no-store'});const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取题目标签目录失败');const data=(p.data??p) as Catalog;setCatalog(data);if(data.editions[0])setEditionId(data.editions[0].id);if(!questionType){const q=data.tags.find(t=>t.type==='question_type');if(q)setQuestionType(q.code);}}catch(e){setError(e instanceof Error?e.message:'读取题目标签目录失败');}})();},[courseId]);
 const availableEditions=catalog?.editions??[];
 const edition=availableEditions.find(e=>e.id===editionId);
 useEffect(()=>{
  if(!courseId||!versionId){setBoundEditionId('');return;}
  setNodeId('');
  void (async()=>{
   try{
    const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/versions/'+encodeURIComponent(versionId)+'/textbook-editions',{cache:'no-store'});
    const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取教材绑定失败');
    const bindings=(p.data?.bindings??p.bindings??[]) as Array<{textbookEditionId:string;isPrimary:boolean}>;
    const primary=bindings.find(x=>x.isPrimary)??bindings[0];
    setBoundEditionId(primary?.textbookEditionId??'');
    if(primary)setEditionId(primary.textbookEditionId);
   }catch(e){setError(e instanceof Error?e.message:'读取教材绑定失败');}
  })();
 },[courseId,versionId]);
 async function bindEdition(){
  if(!courseId||!versionId||!editionId)return;
  setBindingBusy(true);setError('');setNotice('');
  try{
   const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/versions/'+encodeURIComponent(versionId)+'/textbook-editions',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({textbookEditionId:editionId,isPrimary:true})});
   const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'绑定教材版本失败');
   setBoundEditionId(editionId);setNodeId('');setNotice('教材版本已绑定到当前课程版本，可继续进行题目知识点标注。');
  }catch(e){setError(e instanceof Error?e.message:'绑定教材版本失败');}
  finally{setBindingBusy(false);}
 }
 const questionTypes=catalog?.tags.filter(t=>t.type==='question_type')??[];
 const extraTagOptions=catalog?.tags.filter(t=>t.type!=='question_type')??[];
 async function save(){
  if(!courseId||!versionId||!editionId||boundEditionId!==editionId||!sceneId.trim()||!questionId.trim()||!stem.trim()||!questionType||!nodeId){setError('请完整填写课程版本、教材版本、场景、题目和知识点。');return;}
  setBusy(true);setError('');setNotice('');
  try{
   const tagCodes=extraTags.split(/[，,]/).map(x=>x.trim()).filter(Boolean);
   const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/assessment-items',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({courseVersionId:versionId,textbookEditionId:editionId,sceneId:sceneId.trim(),questionId:questionId.trim(),stem,questionTypeTagCode:questionType,points:Number(points),knowledgeMappings:[{nodeId,weight:1}],tags:tagCodes})});
   const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'保存题目标签失败');
   setNotice('题目已登记，知识点和题型标签已由当前教师确认，可用于后续正式学情证据归集。');
   setQuestionId('');setStem('');
   const refresh=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/assessment-items',{cache:'no-store'});const rp=await refresh.json();if(refresh.ok)setCatalog((rp.data??rp) as Catalog);
  }catch(e){setError(e instanceof Error?e.message:'保存题目标签失败');}finally{setBusy(false);}
 }
 return <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-sm">
  <div className="border-b border-border pb-4"><p className="text-sm font-medium text-primary">知识图谱 · 统一题目标签</p><h2 className="mt-1 text-xl font-semibold">题目知识点标注</h2><p className="mt-1 text-sm text-muted-foreground">教师将课程题目关联到课程版本已绑定的教材知识点。保存即代表教师确认，AI 或外部识别建议不能直接成为正式映射。</p></div>
  {error?<p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>:null}
  {notice?<p role="status" className="mt-4 rounded-lg bg-muted p-3 text-sm">{notice}</p>:null}
  <div className="mt-5 grid gap-4 md:grid-cols-2">
   <label className="text-sm font-medium">学校课程<select value={courseId} onChange={e=>setCourseId(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="">请选择课程</option>{courses.map(c=><option key={c.id} value={c.id}>{c.title} · {c.subject} {c.grade}</option>)}</select></label>
   <label className="text-sm font-medium">课程版本<select value={versionId} onChange={e=>setVersionId(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="">请选择版本</option>{versions.map(v=><option key={v.id} value={v.id}>V{v.versionNumber}</option>)}</select></label>
   <label className="text-sm font-medium md:col-span-2">教材版本（选择后绑定到当前课程版本）<select value={editionId} onChange={e=>{setEditionId(e.target.value);setNodeId('');}} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="">请选择已启用教材版本</option>{availableEditions.map(e=><option key={e.id} value={e.id}>{e.subjectName} · {e.gradeName} · {e.editionName} · {e.publisherName} · {e.volumeName}</option>)}</select><span className="mt-1 block text-xs text-muted-foreground">{boundEditionId===editionId&&editionId?'当前教材已绑定':'尚未绑定到所选课程版本'}</span></label>
   {!availableEditions.length?<p className="text-sm text-muted-foreground md:col-span-2">暂无已启用教材版本。请平台管理员先完成目录审核和启用。</p>:null}
   <div className="md:col-span-2"><button type="button" disabled={bindingBusy||!editionId||!versionId||boundEditionId===editionId} onClick={()=>void bindEdition()} className="rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-50">{bindingBusy?'绑定中…':'绑定为当前课程版本教材'}</button></div>
   <label className="text-sm font-medium">课堂场景 ID<input value={sceneId} onChange={e=>setSceneId(e.target.value)} placeholder="对应原生课堂中的 scene ID" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
   <label className="text-sm font-medium">题目 ID<input value={questionId} onChange={e=>setQuestionId(e.target.value)} placeholder="对应测验题目 ID" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
   <label className="text-sm font-medium md:col-span-2">题目内容<textarea value={stem} onChange={e=>setStem(e.target.value)} rows={3} maxLength={12000} placeholder="粘贴课程中的题干，便于题目归档与追溯" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
   <label className="text-sm font-medium">题型标签<select value={questionType} onChange={e=>setQuestionType(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="">选择题型</option>{questionTypes.map(t=><option key={t.code} value={t.code}>{t.name}</option>)}</select></label>
   <label className="text-sm font-medium">题目分值<input type="number" min="0" max="10000" step="0.5" value={points} onChange={e=>setPoints(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
   <label className="text-sm font-medium md:col-span-2">教材知识点<select value={nodeId} onChange={e=>setNodeId(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="">选择知识点</option>{edition?.nodes.filter(n=>n.type==='knowledge_point'||n.type==='skill'||n.type==='competency').map(n=><option key={n.id} value={n.id}>{n.code} · {n.name}</option>)}</select><span className="mt-1 block text-xs text-muted-foreground">当前版本先支持单个主知识点映射（权重 1.0）；多知识点权重分配将在后续界面扩展。</span></label>
   <label className="text-sm font-medium md:col-span-2">其他统一标签代码（可选，逗号分隔）<input value={extraTags} onChange={e=>setExtraTags(e.target.value)} placeholder={extraTagOptions.slice(0,3).map(t=>t.code).join(', ')} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/><span className="mt-1 block text-xs text-muted-foreground">可用标签类别：能力、难度、认知层次、错因、教学活动、评价方式。请输入系统已有标签代码。</span></label>
  </div>
  <div className="mt-5 flex flex-wrap items-center gap-3"><button type="button" disabled={busy||loading||!availableEditions.length||boundEditionId!==editionId} onClick={()=>void save()} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy?'保存中…':'教师确认并保存题目标签'}</button><span className="text-xs text-muted-foreground">当前已登记题目：{catalog?.items.length??0} 道</span></div>
  {catalog?.items.length?<div className="mt-5 border-t border-border pt-4"><h3 className="text-sm font-semibold">最近登记的题目</h3><div className="mt-2 space-y-2">{catalog.items.slice(0,10).map(item=><div key={item.id} className="rounded-lg bg-muted/40 p-3"><p className="text-sm font-medium">{item.stem||item.questionId}</p><p className="mt-1 text-xs text-muted-foreground">题目编号 {item.itemCode} · 场景 {item.sceneId} · {item.knowledgeMappings.map(m=>m.nodeName+'（'+m.weight+'）').join('、')}</p></div>)}</div></div>:null}
 </section>;
}
