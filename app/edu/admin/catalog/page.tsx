'use client';

import { useEffect, useState } from 'react';

type Counts = { standards:number; editions:number; nodes:number; relations:number; tags:number };
type Batch = { id:string; sourceName:string; sourceVersion:string; status:string; standardsCount:number; editionsCount:number; nodesCount:number; tagsCount:number; relationCount:number; createdAt:string };
type CatalogState = { standards:Array<{id:string;code:string;name:string;version:string;status:string}>; editions:Array<{id:string;subjectName:string;gradeName:string;editionName:string;publisherName:string;textbookName:string;volumeName:string;status:string}>; tags:Array<{id:string;code:string;type:string;name:string;status:string}>; batches:Batch[] };

const example = `{
  "sourceName": "经授权的教材目录数据来源",
  "sourceVersion": "2026-v1",
  "standards": [
    { "code": "CN-STD-CODE", "name": "课程标准名称", "version": "版本号" }
  ],
  "editions": [
    {
      "code": "TEXTBOOK-EDITION-CODE",
      "standardCode": "CN-STD-CODE",
      "subjectCode": "math",
      "subjectName": "数学",
      "gradeCode": "G7",
      "gradeName": "七年级",
      "academicStage": "junior_secondary",
      "editionCode": "EDITION-CODE",
      "editionName": "教材版本名称",
      "publisherCode": "PUBLISHER-CODE",
      "publisherName": "出版社名称",
      "textbookName": "教材名称",
      "volumeCode": "上册",
      "volumeName": "上册"
    }
  ],
  "nodes": [
    { "editionCode": "TEXTBOOK-EDITION-CODE", "code": "U1", "type": "unit", "name": "单元名称" },
    { "editionCode": "TEXTBOOK-EDITION-CODE", "code": "U1-K1", "parentCode": "U1", "type": "knowledge_point", "name": "知识点名称" }
  ],
  "relations": [
    { "editionCode": "TEXTBOOK-EDITION-CODE", "fromCode": "U1-K1", "toCode": "U1-K2", "type": "prerequisite" },
    { "editionCode": "TEXTBOOK-EDITION-CODE", "fromCode": "U1-K1", "toCode": "U1-K3", "type": "related" }
  ],
  "tags": [
    { "code": "QUESTION_SINGLE_CHOICE", "type": "question_type", "name": "单选题" }
  ]
}`;

export default function EduCatalogAdminPage() {
  const [catalog,setCatalog]=useState<CatalogState|null>(null);
  const [fileText,setFileText]=useState('');
  const [fileName,setFileName]=useState('');
  const [counts,setCounts]=useState<Counts|null>(null);
  const [digest,setDigest]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);

  async function refresh() {
    const response=await fetch('/api/edu/admin/catalog-import',{cache:'no-store'});
    const payload=await response.json();
    if(!response.ok) throw new Error(payload?.message||payload?.error||'读取目录管理数据失败');
    setCatalog(payload.data??payload);
  }
  useEffect(()=>{ void refresh().catch((e)=>setError(e instanceof Error?e.message:'读取失败')); },[]);


  async function changeCatalogStatus(kind:'curriculum-standards'|'catalog',id:string,status:'active'|'retired') {
    setBusy(true);setError('');setNotice('');
    try {
      const endpoint=kind==='catalog'?'/api/edu/admin/catalog/'+encodeURIComponent(id)+'/status':'/api/edu/admin/curriculum-standards/'+encodeURIComponent(id)+'/status';
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,reason:'平台管理员在教材目录审核页面执行状态变更'})});
      const payload=await response.json();
      if(!response.ok) throw new Error(payload?.message||payload?.error?.message||'目录状态更新失败');
      setNotice(status==='active'?'审核通过，目录已启用。':'目录已停用。');
      await refresh();
    } catch(e) { setError(e instanceof Error?e.message:'目录状态更新失败'); }
    finally { setBusy(false); }
  }

  async function validate() {
    if(!fileText) return;
    setBusy(true); setError(''); setNotice(''); setCounts(null); setDigest('');
    try {
      const response=await fetch('/api/edu/admin/catalog-import?validateOnly=1',{method:'POST',headers:{'Content-Type':'application/json'},body:fileText});
      const payload=await response.json();
      if(!response.ok) throw new Error(payload?.message||payload?.error||'目录校验失败');
      const data=payload.data??payload;
      if(!data.valid) throw new Error((data.issues??[]).join('；')||'目录结构校验失败');
      setCounts(data.counts); setDigest(data.digest);
      setNotice(data.message||'结构校验通过。');
    } catch(e) { setError(e instanceof Error?e.message:'目录校验失败'); }
    finally { setBusy(false); }
  }

  async function importFile() {
    if(!fileText||!digest||!counts) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response=await fetch('/api/edu/admin/catalog-import',{method:'POST',headers:{'Content-Type':'application/json'},body:fileText});
      const payload=await response.json();
      if(!response.ok) throw new Error(payload?.message||payload?.error||'目录导入失败');
      const data=payload.data??payload;
      setNotice(data.duplicate?'检测到相同文件已导入，没有重复写入。':'目录导入成功，所有变更已在同一数据库事务中提交。');
      setCounts(null); setDigest(''); setFileText(''); setFileName('');
      await refresh();
    } catch(e) { setError(e instanceof Error?e.message:'目录导入失败'); }
    finally { setBusy(false); }
  }

  return <main className="min-h-screen bg-background px-6 py-8 text-foreground">
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="border-b border-border pb-5">
        <p className="text-sm font-semibold text-primary">OpenMAIC Edu · 平台管理</p>
        <h1 className="mt-1 text-2xl font-semibold">教材版本与知识图谱目录管理</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">导入经授权的中国课程标准、教材版本、知识节点和统一题目标签。导入内容先进入草稿状态，不会自动成为学校课程，也不会自动生成学生掌握度。</p>
      </header>

      {error?<p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>:null}
      {notice?<p role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">{notice}</p>:null}

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold">导入教材目录 JSON</h2>
        <p className="mt-1 text-sm text-muted-foreground">支持 .json 文件，最大 5 MB。先进行只读结构校验，再由管理员确认导入。</p>
        <label className="mt-4 block text-sm font-medium">选择目录文件
          <input type="file" accept=".json,application/json" className="mt-2 block w-full text-sm" onChange={async(e)=>{const f=e.target.files?.[0];if(!f)return;setFileName(f.name);setFileText(await f.text());setCounts(null);setDigest('');setError('');setNotice('');}} />
        </label>
        {fileName?<p className="mt-2 text-xs text-muted-foreground">已选择：{fileName} · {(new TextEncoder().encode(fileText).length/1024).toFixed(1)} KB</p>:null}
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" disabled={busy||!fileText} onClick={()=>void validate()} className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50">{busy?'处理中…':'校验并预览'}</button>
          <button type="button" disabled={busy||!digest||!counts} onClick={()=>void importFile()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">确认导入目录</button>
        </div>
        {counts?<div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {Object.entries({课程标准:counts.standards,教材版本:counts.editions,知识节点:counts.nodes,关系边:counts.relations,统一标签:counts.tags}).map(([label,value])=><div key={label} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value.toLocaleString()}</p></div>)}
        </div>:null}
        <details className="mt-5">
          <summary className="cursor-pointer text-sm font-medium">查看 JSON 格式示例</summary>
          <pre className="mt-3 max-h-96 overflow-auto rounded-lg bg-muted p-4 text-xs leading-5">{example}</pre>
          <p className="mt-2 text-xs text-muted-foreground">知识节点需按父节点在前、子节点在后的顺序排列；关系边在节点导入后写入，fromCode/toCode 必须属于同一教材版本。先修关系 prerequisite 表示 fromCode 是 toCode 的前置知识。</p>
        </details>
      </section>

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold">课程标准审核</h2>
        {catalog?.standards.length?<div className="mt-3 divide-y divide-border">{catalog.standards.map(s=><div key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{s.name} · {s.version}</p><p className="text-xs text-muted-foreground">{s.code} · {s.status==='active'?'已启用':s.status==='retired'?'已停用':'待审核'}</p></div><div className="flex gap-2">{s.status!=='active'?<button type="button" disabled={busy} onClick={()=>void changeCatalogStatus('curriculum-standards',s.id,'active')} className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-50">审核并启用</button>:<button type="button" disabled={busy} onClick={()=>void changeCatalogStatus('curriculum-standards',s.id,'retired')} className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-50">停用</button>}</div></div>)}</div>:<p className="mt-3 text-sm text-muted-foreground">暂无课程标准。</p>}
      </section>

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold">当前目录概览</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-muted/40 p-4"><p className="text-sm text-muted-foreground">教材版本</p><p className="mt-1 text-2xl font-semibold tabular-nums">{catalog?.editions.length??'—'}</p></div>
          <div className="rounded-lg bg-muted/40 p-4"><p className="text-sm text-muted-foreground">统一标签</p><p className="mt-1 text-2xl font-semibold tabular-nums">{catalog?.tags.length??'—'}</p></div>
        </div>
        {catalog?.editions.length?<div className="mt-4 divide-y divide-border">{catalog.editions.slice(0,20).map((e)=><div key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><p className="font-medium">{e.subjectName} · {e.gradeName} · {e.editionName}</p><p className="mt-1 text-xs text-muted-foreground">{e.publisherName} · {e.textbookName} {e.volumeName} · {e.status==='active'?'已启用':e.status==='retired'?'已停用':'待审核'}</p></div><div>{e.status!=='active'?<button type="button" disabled={busy} onClick={()=>void changeCatalogStatus('catalog',e.id,'active')} className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-50">审核并启用</button>:<button type="button" disabled={busy} onClick={()=>void changeCatalogStatus('catalog',e.id,'retired')} className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-50">停用</button>}</div></div>)}</div>:<p className="mt-4 text-sm text-muted-foreground">尚无教材版本目录。请在获得授权的教材数据后导入。</p>}
      </section>

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold">最近导入记录</h2>
        {catalog?.batches.length?<div className="mt-3 space-y-3">{catalog.batches.map((b)=><div key={b.id} className="rounded-lg border border-border p-3"><div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-medium">{b.sourceName} · {b.sourceVersion}</p><span className="text-xs text-muted-foreground">{new Date(b.createdAt).toLocaleString()}</span></div><p className="mt-2 text-xs text-muted-foreground">课程标准 {b.standardsCount} · 教材版本 {b.editionsCount} · 知识节点 {b.nodesCount} · 关系边 {b.relationCount??0} · 标签 {b.tagsCount}</p></div>)}</div>:<p className="mt-3 text-sm text-muted-foreground">暂无导入记录。</p>}
      </section>
    </div>
  </main>;
}
