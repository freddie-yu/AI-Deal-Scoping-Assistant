import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {z} from 'zod';
import {ScopeCommands} from '../src/application/scope.js';
import {SessionCommands} from '../src/application/sessions.js';
import {JsonSessionRepository} from '../src/persistence/json-repository.js';
import {MultiDocumentAnalysisSchema} from '../src/domain/analysis.js';
import {multiDocumentPrompt} from '../src/ai/analysis-prompt.js';
import {boundedRequest,readProviderResponse,type ProviderAttempt} from '../src/ai/bounded-provider.js';
import {generateAndAccept} from '../tests/helpers/phase2.js';
import {EstimationCommands} from '../src/application/estimation.js';
import {QualityCommands} from '../src/application/quality.js';
import {ExportCommands} from '../src/application/export.js';
// Hard-coded fictional independent interview documents only; no path or arbitrary text accepted.
const docs=[
 {title:'Synthetic Sales interview',text:'虚构零售商希望减少订单状态争议造成的重复核对。\n销售部门称 ERP 是发货状态的唯一权威来源。\n客服必须在通知顾客前复核有争议的发货状态。'},
 {title:'Synthetic Warehouse interview',text:'仓储部门称 WMS 是发货状态的唯一权威来源，ERP 可能延迟。\n仅分配到异常的主管可以批准处理。\n尚未确认哪个系统是争议发货状态的权威来源。'}
];
const outDir=new URL('./multi-live/',import.meta.url);mkdirSync(outDir,{recursive:true});
const save=(name:string,value:unknown)=>writeFileSync(new URL(name,outDir),JSON.stringify(value,null,2));
let key='';for await(const c of process.stdin){key+=c.toString();if(key.length>512)throw Error('Invalid input');}key=key.trim();
if(!/^rc-[A-Za-z0-9_-]{10,}$/.test(key))throw Error('Invalid API key');
const base='https://developer.amd.com.cn/radeon/api/v1';const model='DeepSeek-V4.1-Flash';
const usage=async()=>{const r=await fetch(base+'/usage',{headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('Usage unavailable');return r.json() as Promise<any>};
const dir=mkdtempSync(join(tmpdir(),'multi-live-'));const result:any={fixture:docs,model,startedAt:new Date().toISOString()};
try{
 const before=await usage();
 if(before.tf_credits_tier!=='base'||before.tf_credits_plan_pro!==false||before.tf_credits_paid_today!==false||Number(before.daily_cost_remaining_usd)<0.05)throw Error('Free allowance not verified');
 const repo=new JsonSessionRepository(dir);
 const scope=new ScopeCommands(repo,undefined,async request=>{
  const active=request.context.activeSourceIds.map(id=>request.context.documents[id]!);
  if(JSON.stringify(active.map(d=>({title:d.title,text:d.text})))!==JSON.stringify(docs))throw Error('Only exact preregistered fictional documents allowed');
  const sections=active.flatMap(d=>d.sectionIds.map(id=>({documentId:d.id,id,text:d.text.slice(request.context.sourceSections[id]!.start,request.context.sourceSections[id]!.end).trim()})));
  const body={model,stream:false,temperature:0,max_tokens:3000,reasoning_effort:'none',response_format:{type:'json_object'},messages:[{role:'system',content:multiDocumentPrompt(active.map(d=>d.id))+'\nJSON schema: '+JSON.stringify(z.toJSONSchema(MultiDocumentAnalysisSchema))},{role:'user',content:JSON.stringify(sections)}]};
  const started=Date.now(),attempts:ProviderAttempt[]=[];
  result.request=body;result.attempts=attempts;
  const r=await boundedRequest(async signal=>readProviderResponse(await fetch(base+'/chat/completions',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),signal})),{budgetMs:90000,attempts});
  result.durationMs=Date.now()-started;result.httpStatus=r.status;
  const data=r.body as any;result.finalContent=data.choices?.[0]?.message?.content??null;result.usage=data.usage??null;
  if(r.status!==200||!result.finalContent)throw Error('AMD HTTP '+r.status);
  return {output:JSON.parse(result.finalContent),metadata:{provider:'AMD synthetic multi-document evaluation',mode:'LIVE',model}};
 });
 let s=await new SessionCommands(repo).create({customerName:'Fictional retailer',opportunityName:'Synthetic multi-document case',providerMode:'PILOT'});
 for(const [i,d] of docs.entries())s=await scope.saveInput(s.id,{expectedRevision:s.revision,...d,inputKind:'PASTED_TEXT',sanitized:true,sourceAction:i?'APPEND':'REPLACE'});
 const pre=s;result.activeSourceIds=s.activeSourceIds;
 try{s=await scope.analyze(s.id,{expectedRevision:s.revision});result.accepted=true;}catch(e:any){result.accepted=false;result.error=e.message;result.noMutation=JSON.stringify(await repo.load(s.id))===JSON.stringify(pre);throw e;}
 result.scopeBefore={requirements:Object.values(s.requirements),questions:Object.values(s.questions),reconciliation:s.sourceReconciliations?.at(-1)};
 const row=s.sourceReconciliations!.at(-1)!;
 const c=row.conflicts.find(c=>c.claims.some(a=>a.documentId==='DOC_01'&&a.excerpt.includes('ERP'))&&c.claims.some(a=>a.documentId==='DOC_02'&&a.excerpt.includes('WMS')));
 if(!c)throw Error('Model did not identify opposing cross-document claims; no automatic repair');
 for(const collection of ['requirements','assumptions','questions'] as const)for(const x of Object.values(s[collection]))s=await scope.review(s.id,collection,x.id,{expectedRevision:s.revision});
 try{await scope.approve(s.id,{expectedRevision:s.revision});result.unresolvedApprovalBlocked=false;}catch{result.unresolvedApprovalBlocked=true;}
 if(!result.unresolvedApprovalBlocked)throw Error('Approval unexpectedly unblocked');
 const choice=c.claims.findIndex(a=>a.documentId==='DOC_02'&&a.excerpt.includes('WMS'));
 s=await scope.resolveConflict(s.id,c.id,{expectedRevision:s.revision,selectedIndex:choice,reviewer:'Synthetic reviewer',rationale:'Fictional adjudication exercise: warehouse owns disputed dispatch authority.',requirementType:'DATA'});
 s=await scope.reviewSources(s.id,{expectedRevision:s.revision,reviewer:'Synthetic reviewer',note:'Scripted review of both fictional documents; not customer approval.',confirmed:true});
 for(const collection of ['requirements','assumptions','questions'] as const)for(const x of Object.values(s[collection]).filter(r=>r.lifecycle==='ACTIVE'))s=await scope.review(s.id,collection,x.id,{expectedRevision:s.revision});
 s=await scope.approve(s.id,{expectedRevision:s.revision});result.reviewedApproval=true;
 for(const op of ['prd-scope','architecture','strategies','delivery'] as const)s=await generateAndAccept(repo,s,op);
 const estimate=new EstimationCommands(repo);s=await estimate.prepare(s.id,{expectedRevision:s.revision});s=await estimate.review(s.id,{expectedRevision:s.revision,confirmed:true});s=await estimate.calculate(s.id,{expectedRevision:s.revision});
 s=await new QualityCommands(repo).evaluate(s.id,{expectedRevision:s.revision});let p=await new ExportCommands(repo).preview(s.id);result.gate=p.gate.status;result.blocking=p.gate.issues.filter(i=>i.blocking);result.coverage=s.gate!.coverage;
 const ex=new ExportCommands(repo);if(p.gate.status==='REVIEW_REQUIRED'){await ex.acknowledge(s.id,{expectedRevision:s.revision,snapshotHash:p.snapshotHash,confirmed:true});p=await ex.preview(s.id);}
 if(p.gate.status!=='BLOCKED'){const exported=await ex.download(s.id,{expectedRevision:s.revision,snapshotHash:p.snapshotHash});result.exportHash=exported.receipt.fileHash;result.exportHashVerified=result.exportHash===createHash('sha256').update(exported.markdown).digest('hex');writeFileSync(new URL('export.md',outDir),exported.markdown);}
 result.reconciliationAfter=s.sourceReconciliations;
 const after=await usage();result.freeUsage={requests:after.all_time.requests-before.all_time.requests,tokens:after.all_time.total_tokens-before.all_time.total_tokens,points:after.daily_cost_used_usd-before.daily_cost_used_usd,paidToday:after.tf_credits_paid_today};
}catch(e:any){result.failure=e.message;process.exitCode=1;}finally{key='';result.finishedAt=new Date().toISOString();save('result.json',result);console.log(JSON.stringify({accepted:result.accepted,approval:result.reviewedApproval,export:result.exportHashVerified,gate:result.gate,failure:result.failure,httpStatus:result.httpStatus}));rmSync(dir,{recursive:true,force:true});}
