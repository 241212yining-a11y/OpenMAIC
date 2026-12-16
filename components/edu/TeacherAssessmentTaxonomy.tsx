'use client';

import { useEffect,useMemo,useState } from 'react';

type Course={id:string;title:string;subject:string;grade:string;latestVersion:number|null};
type Version={id:string;versionNumber:number;outline:{sections?:Array<{title:string}>}};
type Node={id:string;code:string;name:string;type:string};
type Edition={id:string;courseVersionId:string|null;versionNumber:number|null;subjectName:string;gradeName:string;editionName:string;publisherName:string;textbookName:string;volumeName:string;nodes:Node[]};
type Tag={code:string;type:string;name:string};
type Mapping={nodeId:string;weight:string};
type Suggestion={questionType:{code:string;name:string;type:string};knowledgeMappings:Array<{nodeId:string;code:string;name:string;type:string;weight:number;rationale:string;confidence:number}>;tags:Array<{code:string;name:string;type:string;rationale:string;confidence:number}>;reviewNotes:string[]};
type Catalog={items:Array<{id:string;itemCode:string;sceneId:string;questionId:string;stem:string;status:string;knowledgeMappings:Array<{nodeId:string;nodeName:string;weight:number;verificationStatus:string}>}>;editions:Edition[];tags:Tag[]};

const TAG_GROUPS:Array<{type:string;label:string}>= [
 {type:'ability',label:'能力维度'},
 {type:'difficulty',label:'难度'},
 {type:'cognitive_level',label:'认知层次'},
 {type:'error_type',label:'常见错因'},
 {type:'teaching_activity',label:'教学活动'},
 {type:'assessment_method',label:'评价方式'},
];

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
 const [mappings,setMappings]=useState<Mapping[]>([{nodeId:'',weight:'1'}]);
 const [selectedTags,setSelectedTags]=useState<string[]>([]);
 const [suggestion,setSuggestion]=useState<Suggestion|null>(null);
 const [suggestionBusy,setSuggestionBusy]=useState(false);
 const [busy,setBusy]=useState(false);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');

 useEffect(()=>{void (async()=>{try{const r=await fetch('/api/edu/courses',{cache:'no-store'});const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取课程失败');const rows=(p.data?.courses??p.courses??[]) as Course[];setCourses(rows);if(rows[0])setCourseId(rows[0].id);}catch(e){setError(e instanceof Error?e.message:'读取课程失败');}})();},[]);
 useEffect(()=>{if(!courseId)return;void (async()=>{setLoading(true);setError('');setCatalog(null);setVersions([]);setVersionId('');try{const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/versions',{cache:'no-store'});const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取课程版本失败');const rows=(p.data?.versions??p.versions??[]) as Version[];setVersions(rows);if(rows[0])setVersionId(rows[0].id);}catch(e){setError(e instanceof Error?e.message:'读取课程版本失败');}finally{setLoading(false);}})();},[courseId]);
 useEffect(()=>{if(!courseId)return;void (async()=>{try{const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/assessment-items',{cache:'no-store'});const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'读取题目标签目录失败');const data=(p.data??p) as Catalog;setCatalog(data);setQuestionType(current=>current||data.tags.find(t=>t.type==='question_type')?.code||'');}catch(e){setError(e instanceof Error?e.message:'读取题目标签目录失败');}})();},[courseId]);
 const availableEditions=catalog?.editions??[];
 const edition=availableEditions.find(e=>e.id===editionId);
 const knowledgeNodes=useMemo(()=>edition?.nodes.filter(n=>n.type==='knowledge_point'||n.type==='skill'||n.type==='competency')??[],[edition]);
 const weightTotal=mappings.reduce((sum,m)=>sum+(m.weight.trim()?Number(m.weight):0),0);
 const weightsValid=mappings.every(m=>m.nodeId&&m.weight.trim()&&Number.isFinite(Number(m.weight))&&Number(m.weight)>0&&Number(m.weight)<=1)&&Math.abs(weightTotal-1)<=0.0001;
 const questionTypes=catalog?.tags.filter(t=>t.type==='question_type')??[];
 const extraTagOptions=catalog?.tags.filter(t=>t.type!=='question_type')??[];
 useEffect(()=>{
  if(!courseId||!versionId){setBoundEditionId('');return;}
  setMappings([{nodeId:'',weight:'1'}]);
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
   setBoundEditionId(editionId);setMappings([{nodeId:'',weight:'1'}]);setNotice('教材版本已绑定到当前课程版本，可继续进行题目知识点标注。');
  }catch(e){setError(e instanceof Error?e.message:'绑定教材版本失败');}
  finally{setBindingBusy(false);}
 }
 function updateMapping(index:number,patch:Partial<Mapping>){
  setMappings(current=>current.map((m,i)=>i===index?{...m,...patch}:m));
 }
 async function requestSuggestion(){
  if(!courseId||!versionId||!editionId||boundEditionId!==editionId||!stem.trim()){setError('请先选择已绑定教材版本并填写题目内容，再生成 AI 建议。');return;}
  setSuggestionBusy(true);setError('');setNotice('');setSuggestion(null);
  try{
   const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/assessment-items/suggest',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({courseVersionId:versionId,textbookEditionId:editionId,stem,points:Number(points)})});
   const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'AI 标签建议生成失败');
   const data=(p.data??p).suggestions as Suggestion;setSuggestion(data);
  }catch(e){setError(e instanceof Error?e.message:'AI 标签建议生成失败');}finally{setSuggestionBusy(false);}
 }
 function applySuggestion(){
  if(!suggestion)return;
  setQuestionType(suggestion.questionType.code);
  setMappings(suggestion.knowledgeMappings.map(m=>({nodeId:m.nodeId,weight:String(m.weight)})));
  setSelectedTags(suggestion.tags.map(t=>t.code));
  setNotice('已将 AI 建议填入编辑区；这些内容仍未保存，需由教师核验并点击“教师确认并保存题目标签”。');
 }
 function toggleTag(code:string,checked:boolean){
  setSelectedTags(current=>checked?[...current,code]:current.filter(x=>x!==code));
 }
 async function save(){
  if(!courseId||!versionId||!editionId||boundEditionId!==editionId||!sceneId.trim()||!questionId.trim()||!stem.trim()||!questionType||!weightsValid){setError('请完整填写题目，并确保至少一个知识点已选择、权重均大于 0 且总和为 1。');return;}
  if(new Set(mappings.map(m=>m.nodeId)).size!==mappings.length){setError('同一道题不能重复选择相同知识点。');return;}
  if(!Number.isFinite(Number(points))||Number(points)<0||Number(points)>10000){setError('题目分值必须在 0 到 10000 之间。');return;}
  setBusy(true);setError('');setNotice('');
  try{
   const r=await fetch('/api/edu/courses/'+encodeURIComponent(courseId)+'/assessment-items',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({courseVersionId:versionId,textbookEditionId:editionId,sceneId:sceneId.trim(),questionId:questionId.trim(),stem,questionTypeTagCode:questionType,points:Number(points),knowledgeMappings:mappings.map(m=>({nodeId:m.nodeId,weight:Number(m.weight)})),tags:selectedTags})});
   const p=await r.json();if(!r.ok)throw new Error(p?.error?.message||'保存题目标签失败');
   setNotice('题目已登记；知识点权重、题型及所选统一标签均已由教师确认，可用于后续正式学情证据归集。');
   setQuestionId('');setStem('');setMappings([{nodeId:'',weight:'1'}]);setSelectedTags([]);setSuggestion(null);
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
   <label className="text-sm font-medium md:col-span-2">教材版本（选择后绑定到当前课程版本）<select value={editionId} onChange={e=>{setEditionId(e.target.value);setMappings([{nodeId:'',weight:'1'}]);}} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="">请选择已启用教材版本</option>{availableEditions.map(e=><option key={e.id} value={e.id}>{e.subjectName} · {e.gradeName} · {e.editionName} · {e.publisherName} · {e.volumeName}</option>)}</select><span className="mt-1 block text-xs text-muted-foreground">{boundEditionId===editionId&&editionId?'当前教材已绑定':'尚未绑定到所选课程版本'}</span></label>
   {!availableEditions.length?<p className="text-sm text-muted-foreground md:col-span-2">暂无已启用教材版本。请平台管理员先完成目录审核和启用。</p>:null}
   <div className="md:col-span-2"><button type="button" disabled={bindingBusy||!editionId||!versionId||boundEditionId===editionId} onClick={()=>void bindEdition()} className="rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-50">{bindingBusy?'绑定中…':'绑定为当前课程版本教材'}</button></div>
   <div className="md:col-span-2 rounded-xl border border-border bg-muted/20 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-sm font-semibold">AI 知识点与标签建议</h3><p className="mt-1 text-xs text-muted-foreground">AI 仅从当前教材版本的有效知识点和统一标签字典中推荐；不会自动写入正式标注或学情证据。</p></div><button type="button" disabled={suggestionBusy||!stem.trim()||boundEditionId!==editionId} onClick={()=>void requestSuggestion()} className="rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">{suggestionBusy?'分析中…':'生成 AI 标注建议'}</button></div>
    {suggestion?<div className="mt-4 space-y-3">
     <div className="rounded-lg border border-border bg-background p-3"><p className="text-sm font-medium">建议题型：{suggestion.questionType.name}</p><p className="mt-2 text-sm font-medium">建议知识点</p>{suggestion.knowledgeMappings.map(m=><div key={m.nodeId} className="mt-2 text-sm"><div className="flex flex-wrap justify-between gap-2"><span>{m.code} · {m.name}</span><span>权重 {(m.weight*100).toFixed(1)}% · 置信度 {(m.confidence*100).toFixed(0)}%</span></div><p className="text-xs text-muted-foreground">{m.rationale}</p></div>)}
      {suggestion.tags.length?<><p className="mt-3 text-sm font-medium">其他标签建议</p>{suggestion.tags.map(t=><p key={t.code} className="mt-1 text-xs">{t.name} · 置信度 {(t.confidence*100).toFixed(0)}% — {t.rationale}</p>)}</>:null}
      {suggestion.reviewNotes.length?<div className="mt-3 rounded-md bg-amber-500/10 p-3"><p className="text-xs font-semibold">教师核验提醒</p>{suggestion.reviewNotes.map((n,i)=><p key={i} className="mt-1 text-xs">{n}</p>)}</div>:null}
     </div>
     <div className="flex flex-wrap items-center gap-2"><button type="button" onClick={applySuggestion} className="rounded-lg bg-secondary px-3 py-2 text-sm font-medium">采用建议并进入编辑区</button><span className="text-xs text-muted-foreground">采用建议不等于正式确认；仍需教师检查后保存。</span></div>
    </div>:null}
   </div>
   <label className="text-sm font-medium">课堂场景 ID<input value={sceneId} onChange={e=>setSceneId(e.target.value)} placeholder="对应原生课堂中的 scene ID" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
   <label className="text-sm font-medium">题目 ID<input value={questionId} onChange={e=>setQuestionId(e.target.value)} placeholder="对应测验题目 ID" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
   <label className="text-sm font-medium md:col-span-2">题目内容<textarea value={stem} onChange={e=>setStem(e.target.value)} rows={3} maxLength={12000} placeholder="粘贴课程中的题干，便于题目归档与追溯" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
   <label className="text-sm font-medium">题目分值<input type="number" min="0" max="10000" step="0.5" value={points} onChange={e=>setPoints(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
   <div className="md:col-span-2 rounded-xl border border-border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">教材知识点映射</h3><p className="mt-1 text-xs text-muted-foreground">一题可关联多个知识点；权重表示该题对各知识点的考查占比，合计必须为 100%。</p></div><span className={'text-sm font-semibold '+(weightsValid?'text-emerald-600':'text-muted-foreground')}>权重合计：{(weightTotal*100).toFixed(1)}%</span></div>
    <div className="mt-3 space-y-3">{mappings.map((mapping,index)=><div key={index} className="grid gap-2 sm:grid-cols-[1fr_130px_auto] sm:items-end">
     <label className="text-sm">知识点<select value={mapping.nodeId} onChange={e=>updateMapping(index,{nodeId:e.target.value})} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"><option value="">选择教材知识点</option>{knowledgeNodes.map(n=><option key={n.id} value={n.id} disabled={mappings.some((m,i)=>i!==index&&m.nodeId===n.id)}>{n.code} · {n.name}</option>)}</select></label>
     <label className="text-sm">权重（0–1）<input type="number" min="0.0001" max="1" step="0.01" value={mapping.weight} onChange={e=>updateMapping(index,{weight:e.target.value})} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2"/></label>
     <button type="button" disabled={mappings.length===1} onClick={()=>setMappings(current=>current.filter((_,i)=>i!==index))} className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-40">移除</button>
    </div>)}</div>
    <button type="button" disabled={!knowledgeNodes.length||mappings.length>=30} onClick={()=>setMappings(current=>[...current,{nodeId:'',weight:'0.1'}])} className="mt-3 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-40">＋ 添加知识点（最多 30 个）</button>
    {!knowledgeNodes.length?<p className="mt-2 text-xs text-muted-foreground">当前教材版本暂无已启用的知识点、技能或能力节点。</p>:null}
    {!weightsValid?<p className="mt-2 text-xs text-amber-700">请检查知识点是否选择完整、权重是否大于 0，以及权重总和是否等于 1。</p>:null}
   </div>
   <div className="md:col-span-2 rounded-xl border border-border p-4">
    <h3 className="text-sm font-semibold">统一标签字典</h3><p className="mt-1 text-xs text-muted-foreground">题型为单选；其余维度从系统已启用标签中多选，不再接受自由输入的标签代码。</p>
    <div className="mt-3"><p className="text-sm font-medium">题型（单选）</p><div className="mt-2 flex flex-wrap gap-3">{questionTypes.map(t=><label key={t.code} className="inline-flex items-center gap-2 text-sm"><input type="radio" name="edu-question-type" checked={questionType===t.code} onChange={()=>setQuestionType(t.code)}/>{t.name}</label>)}</div></div>
    <div className="mt-4 grid gap-4 sm:grid-cols-2">{TAG_GROUPS.map(group=>{const options=extraTagOptions.filter(t=>t.type===group.type);return <div key={group.type}><p className="text-sm font-medium">{group.label}</p>{options.length?<div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">{options.map(t=><label key={t.code} className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedTags.includes(t.code)} onChange={e=>toggleTag(t.code,e.target.checked)}/>{t.name}</label>)}</div>:<p className="mt-1 text-xs text-muted-foreground">目录中暂无已启用标签</p>}</div>;})}</div>
    <p className="mt-3 text-xs text-muted-foreground">已选择其他标签：{selectedTags.length} 个</p>
   </div>
  </div>
  <div className="mt-5 flex flex-wrap items-center gap-3"><button type="button" disabled={busy||loading||!availableEditions.length||boundEditionId!==editionId||!weightsValid} onClick={()=>void save()} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy?'保存中…':'教师确认并保存题目标签'}</button><span className="text-xs text-muted-foreground">当前已登记题目：{catalog?.items.length??0} 道</span></div>
  {catalog?.items.length?<div className="mt-5 border-t border-border pt-4"><h3 className="text-sm font-semibold">最近登记的题目</h3><div className="mt-2 space-y-2">{catalog.items.slice(0,10).map(item=><div key={item.id} className="rounded-lg bg-muted/40 p-3"><p className="text-sm font-medium">{item.stem||item.questionId}</p><p className="mt-1 text-xs text-muted-foreground">题目编号 {item.itemCode} · 场景 {item.sceneId} · {item.knowledgeMappings.map(m=>m.nodeName+'（'+m.weight+'）').join('、')}</p></div>)}</div></div>:null}
 </section>;
}
