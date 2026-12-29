import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {JsonSessionRepository} from '../src/persistence/json-repository.js';
import {SessionCommands} from '../src/application/sessions.js';
import {generateAndAccept} from '../tests/helpers/phase2.js';
import {EstimationCommands} from '../src/application/estimation.js';
import {QualityCommands} from '../src/application/quality.js';
import {ExportCommands} from '../src/application/export.js';
import {ScopeCommands} from '../src/application/scope.js';
import {installKey,clearKey,getAMD,select,amdEval} from './amd-adapter.js';
const cases=JSON.parse(readFileSync(new URL(process.env.DEAL_SUITE==='heldout'?'./heldout-cases.json':'./cases.json',import.meta.url),'utf8'));
const replay=process.env.DEAL_REPLAY==='1';
const evidenceDir=process.env.DEAL_EVIDENCE_DIR??(replay?'red-replay':'green-v1');
if(!/^[a-z0-9-]+$/.test(evidenceDir))throw Error('Use a safe evidence directory name');
mkdirSync(new URL('./'+evidenceDir+'/',import.meta.url),{recursive:true});
const save=(name:string,value:any)=>writeFileSync(new URL('./'+evidenceDir+'/'+name+'.json',import.meta.url),JSON.stringify(value,null,2));

async function run(){
 const result:any={startedAt:new Date().toISOString(),commit:'7a662c4299c5a3013e7b386d0f666ce236bb469c',cases:[]};
 try{
 const models=['DeepSeek-V4.1-Flash'];
 if(!replay){
 const catalog:any=await getAMD('/models');const ls=catalog.data??[];
 const m=ls.find((item:any)=>item.id===models[0]);
 if(!m||!m.supported_parameters?.includes('response_format'))throw Error('DeepSeek structured output unavailable');
 save('model-catalog',[{id:m.id,supported_parameters:m.supported_parameters,json_output:m.json_output,structured_outputs:m.structured_outputs,pricing:m.pricing}]);
 const usage:any=await getAMD('/usage');save('usage-before',usage);
 if(usage.tf_credits_tier!=='base'||usage.tf_credits_plan_pro!==false||usage.tf_credits_paid_today!==false||Number(usage.daily_cost_remaining_usd)<0.05)throw Error('Free allowance not verified; no inference requested');
 }
 const selectedCases=process.env.DEAL_CASES?cases.filter((c:any)=>process.env.DEAL_CASES!.split(",").includes(c.id)):cases;
 for(const model of models) for(const fixture of selectedCases){
 const id=model.replace(/[^A-Za-z0-9_-]/g,'_')+'-'+fixture.id;let audit:any={id,model,fixture:fixture.id};
 const dir=mkdtempSync(join(tmpdir(),'deal-amd-'));
 try {
 const repo=new JsonSessionRepository(dir);const commands=new ScopeCommands(repo,undefined,async request=>{const d=request.context.documents[request.context.activeSourceIds[0]??''];if(!d)throw Error('No source');return amdEval(d.id,d.sectionIds.map(id=>({id,text:d.text.slice(request.context.sourceSections[id]!.start,request.context.sourceSections[id]!.end).trim()})).filter(s=>s.text));});
 let s=await new SessionCommands(repo).create({customerName:'Fictional case',opportunityName:fixture.title,providerMode:'PILOT'});
 s=await commands.saveInput(s.id,{expectedRevision:s.revision,title:fixture.title,text:fixture.lines.join('\n'),inputKind:'PASTED_TEXT',sanitized:true});
 const revision=s.revision;
 select(model,id);
 try{
 s=await commands.analyze(s.id,{expectedRevision:revision});
 audit.accepted=true;audit.requirements=Object.values(s.requirements);audit.questions=Object.values(s.questions);audit.assumptions=Object.values(s.assumptions);
 audit.generationRuns=Object.values(s.generationRuns);
 audit.context=s.context.analysisSectionIds.map(id=>s.artifactSections[id]);
 try{await commands.approve(s.id,{expectedRevision:s.revision});audit.unreviewedApprovalBlocked=false;}catch{audit.unreviewedApprovalBlocked=true;}
 }catch(e:any){audit.accepted=false;audit.error=e.message;audit.paths=e.paths; const persisted=await repo.load(s.id);audit.noMutation=persisted.revision===revision&&Object.keys(persisted.requirements).length===0;}
 if(audit.accepted){
 try{
 // This is a synthetic automated reviewer, not real stakeholder consent.
 for(const collection of ['requirements','assumptions','questions'] as const) for(const item of Object.values(s[collection])) s=await commands.review(s.id,collection,item.id,{expectedRevision:s.revision});
 s=await commands.approve(s.id,{expectedRevision:s.revision});
 audit.reviewedApproval=true;
 for(const op of ['prd-scope','architecture','strategies','delivery'] as const) s=await generateAndAccept(repo,s,op);
 const estimate=new EstimationCommands(repo);s=await estimate.prepare(s.id,{expectedRevision:s.revision});
 s=await estimate.review(s.id,{expectedRevision:s.revision,confirmed:true});s=await estimate.calculate(s.id,{expectedRevision:s.revision});
 s=await new QualityCommands(repo).evaluate(s.id,{expectedRevision:s.revision});
 const ex=new ExportCommands(repo);let p=await ex.preview(s.id);
 audit.gateStatus=p.gate.status; audit.gateIssues=p.gate.issues; 
 if(p.gate.status==='REVIEW_REQUIRED'){await ex.acknowledge(s.id,{expectedRevision:s.revision,snapshotHash:p.snapshotHash,confirmed:true});p=await ex.preview(s.id);}
 if(p.gate.status!=='BLOCKED'){const out=await ex.download(s.id,{expectedRevision:s.revision,snapshotHash:p.snapshotHash});audit.exportHashVerified=out.receipt.fileHash===createHash('sha256').update(out.markdown).digest('hex');audit.exportReceipt=out.receipt;writeFileSync(new URL('./'+evidenceDir+'/'+id+'-export.md',import.meta.url),out.markdown);}
 }catch(e:any){audit.downstreamError=e.message;}
 }
 }finally{rmSync(dir,{recursive:true,force:true});}
 result.cases.push(audit);save('app-results',result);console.log(id+' '+(audit.accepted?'ACCEPTED':'REJECTED'));
 // serial requests; don't exceed any RPM limit
 if(!replay && fixture!==selectedCases.at(-1)) await new Promise(r=>setTimeout(r,16000));
 }
 if(!replay)try{save('usage-after',await getAMD('/usage'));}catch{}
 }catch(e:any){result.error=e.message;console.log('Evaluation stopped: '+e.message);}
 finally{clearKey();result.finishedAt=new Date().toISOString();save('app-results',result);console.log('EVAL_DONE');}
}
if(replay){await run();}
else if(process.argv.includes('--stdin')) {let input='';for await (const chunk of process.stdin) {input+=chunk.toString();if(input.length>512)throw Error('Invalid key input');}installKey(input.trim());input='';await run();}
else {console.log('Supply the key privately via stdin with --stdin (never in CLI arguments)');process.exitCode=1;}
