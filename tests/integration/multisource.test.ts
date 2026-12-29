import { expect,it } from 'vitest';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ScopeCommands } from '../../src/application/scope.js';
import { SessionCommands } from '../../src/application/sessions.js';
import { JsonSessionRepository } from '../../src/persistence/json-repository.js';
it('appends a distinct document and keeps the original immutable',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'multi-red-'));try{
 const repo=new JsonSessionRepository(dir),c=new ScopeCommands(repo);let s=await new SessionCommands(repo).create({customerName:'Example',opportunityName:'Reconcile',providerMode:'PILOT'});
 s=await c.saveInput(s.id,{expectedRevision:s.revision,title:'Sales',text:'DATA | HIGH | ERP owns dispatch status.',inputKind:'PASTED_TEXT',sanitized:true});
 const first=structuredClone(s.documents.DOC_01);
 s=await c.saveInput(s.id,{expectedRevision:s.revision,title:'Warehouse',text:'DATA | HIGH | WMS owns dispatch status.',inputKind:'PASTED_TEXT',sanitized:true,sourceAction:'APPEND'});
 expect(s.activeSourceIds).toEqual(['DOC_01','DOC_02']);expect(s.documents.DOC_01).toEqual(first);
 }finally{await rm(dir,{recursive:true,force:true});}
});

import { createHash } from 'node:crypto';
import { QualityCommands } from '../../src/application/quality.js';
import { EstimationCommands } from '../../src/application/estimation.js';
import { ExportCommands } from '../../src/application/export.js';
import { generateAndAccept } from '../helpers/phase2.js';
import { DeliverableCommands } from '../../src/application/deliverables.js';
import { vi } from 'vitest';
const sales='FR | HIGH | Staff review disputed dispatch status.\nDATA | HIGH | ERP is authoritative for dispatch status.';
const warehouse='SEC | HIGH | Only assigned supervisors approve dispatch exceptions.\nDATA | HIGH | WMS is authoritative for dispatch status.';
async function populate(c:ScopeCommands,repo:JsonSessionRepository){
 let s=await new SessionCommands(repo).create({customerName:'Synthetic',opportunityName:'Dispatch scope',providerMode:'PILOT'});
 s=await c.saveInput(s.id,{expectedRevision:s.revision,title:'Sales interview',text:sales,inputKind:'PASTED_TEXT',sanitized:true});
 return c.saveInput(s.id,{expectedRevision:s.revision,title:'Warehouse interview',text:warehouse,inputKind:'PASTED_TEXT',sanitized:true,sourceAction:'APPEND'});
}
const claims=[{documentId:'DOC_01',sectionId:'SRC_02',excerpt:'ERP is authoritative for dispatch status.',relation:'CONTEXT'},{documentId:'DOC_02',sectionId:'SRC_04',excerpt:'WMS is authoritative for dispatch status.',relation:'CONTEXT'}];
async function reviewItems(c:ScopeCommands,s:Awaited<ReturnType<typeof populate>>){
 for(const collection of ['requirements','assumptions','questions'] as const)for(const item of Object.values(s[collection]).filter(r=>r.lifecycle==='ACTIVE'))s=await c.review(s.id,collection,item.id,{expectedRevision:s.revision});
 return s;
}
it('multi-document review blocks approval; manual conflict resolution excludes losing claim, stores audit and exports only approved scope',async()=>{
 let dir=await mkdtemp(join(tmpdir(),'multi-green-'));vi.stubEnv('PILOT_LOCAL_MODEL','');
 try{
 const repo=new JsonSessionRepository(dir),c=new ScopeCommands(repo);let s=await populate(c,repo);
 s=await c.analyze(s.id,{expectedRevision:s.revision});
 expect(Object.values(s.requirements).map(r=>r.evidence[0]!.documentId)).toEqual(['DOC_01','DOC_01','DOC_02','DOC_02']);
 expect(Object.values(s.generationRuns).at(-1)!.inputs.map(a=>'id' in a.node?a.node.id:undefined)).toEqual(['DOC_01','DOC_02']);
 s=await reviewItems(c,s);await expect(c.approve(s.id,{expectedRevision:s.revision})).rejects.toThrow(/reconciliation/i);
 s=await c.reportConflict(s.id,{expectedRevision:s.revision,topic:'Dispatch authority',claims});
 const rev=s.revision;
 await expect(c.reviewSources(s.id,{expectedRevision:rev,reviewer:'R1',note:'Checked both',confirmed:true})).rejects.toThrow(/resolve/i);
 await expect(new DeliverableCommands(repo).generate(s.id,{expectedRevision:rev,operation:'prd-scope'})).rejects.toThrow();
 await expect(c.resolveConflict(s.id,'CF_01',{expectedRevision:rev,selectedIndex:2,reviewer:'R1',rationale:'Invalid',requirementType:'DATA'})).rejects.toThrow();
 await expect(c.resolveConflict(s.id,'CF_01',{expectedRevision:rev-1,selectedIndex:1,reviewer:'R1',rationale:'Stale',requirementType:'DATA'})).rejects.toMatchObject({code:'CONFLICT'});
 expect(await repo.load(s.id)).toEqual(s);
 s=await c.resolveConflict(s.id,'CF_01',{expectedRevision:rev,selectedIndex:1,reviewer:'R1',rationale:'Synthetic business owner confirms WMS is authoritative for dispatch',requirementType:'DATA'});
 const choice=s.sourceReconciliations!.at(-1)!.conflicts[0]!.decision!;
 expect(s.requirements[choice.requirementId]!.description).toBe(claims[1]!.excerpt);
 expect(s.requirements[choice.requirementId]!.review).toBe('DRAFT');
 expect(choice.excludedRequirementIds).toEqual(['DATA_01']);expect(s.requirements.DATA_01!.inclusion).toBe('EXCLUDED');
 await expect(c.approve(s.id,{expectedRevision:s.revision})).rejects.toThrow();
 s=await c.reviewSources(s.id,{expectedRevision:s.revision,reviewer:'R1',note:'Compared both source versions and selected scope',confirmed:true});
 s=await reviewItems(c,s);s=await c.approve(s.id,{expectedRevision:s.revision});
 for(const op of ['prd-scope','architecture','strategies','delivery'] as const)s=await generateAndAccept(repo,s,op);
 const e=new EstimationCommands(repo);s=await e.prepare(s.id,{expectedRevision:s.revision});s=await e.review(s.id,{expectedRevision:s.revision,confirmed:true});s=await e.calculate(s.id,{expectedRevision:s.revision});
 s=await new QualityCommands(repo).evaluate(s.id,{expectedRevision:s.revision});
 const ex=new ExportCommands(repo);let p=await ex.preview(s.id);expect(p.gate.issues.filter(i=>i.blocking)).toEqual([]);expect(p.gate.status).toBe('REVIEW_REQUIRED');
 expect(p.markdown).toContain('Cross-document reconciliation');expect(p.markdown).toContain('ERP is authoritative for dispatch status.');expect(p.markdown).toContain('WMS is authoritative for dispatch status.');expect(p.markdown).toContain('Synthetic business owner confirms');
 expect(s.gate!.coverage.eligibleRequirementIds).not.toContain('DATA_01');expect(s.gate!.coverage.eligibleRequirementIds).toContain(choice.requirementId);
 await ex.acknowledge(s.id,{expectedRevision:s.revision,snapshotHash:p.snapshotHash,confirmed:true});p=await ex.preview(s.id);const out=await ex.download(s.id,{expectedRevision:s.revision,snapshotHash:p.snapshotHash});
 expect(out.receipt.fileHash).toBe(createHash('sha256').update(out.markdown).digest('hex'));
 s=await repo.load(s.id);const prior=structuredClone(s.sourceReconciliations);
 const oldDoc=structuredClone(s.documents.DOC_01);
 await expect(c.saveInput(s.id,{expectedRevision:s.revision,title:'Ambiguous',text:sales,inputKind:'PASTED_TEXT',sanitized:true})).rejects.toThrow(/exact document/);
 s=await c.saveInput(s.id,{expectedRevision:s.revision,title:'Sales correction',text:'FR | HIGH | Sales confirms the new dispatch workflow.',inputKind:'PASTED_TEXT',sanitized:true,replaceDocumentId:'DOC_01'});
 expect(s.activeSourceIds).toEqual(['DOC_03','DOC_02']);expect(s.documents.DOC_01).toEqual(oldDoc);expect(s.documents.DOC_03!.supersedesId).toBe('DOC_01');expect(s.sourceReconciliations).toEqual(prior);
 expect(s.scopeReviewFingerprint).toBeNull();
 await expect(ex.preview(s.id)).rejects.toThrow();await expect(c.approve(s.id,{expectedRevision:s.revision})).rejects.toThrow(/current document/i);
 s=await c.analyze(s.id,{expectedRevision:s.revision});expect(s.sourceReconciliations).toHaveLength(2);expect(s.sourceReconciliations![0]).toEqual(prior![0]);
 }finally{vi.unstubAllEnvs();await rm(dir,{recursive:true,force:true});}
},120000);
it('local model receives separately identified sources and proposed conflict, rejects a missing source or fabricated citation',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'multi-provider-'));vi.stubEnv('PILOT_LOCAL_MODEL','test-local-model');
 try{
 const repo=new JsonSessionRepository(dir),c=new ScopeCommands(repo);let s=await populate(c,repo);
 const r={type:'FR',description:'Staff review disputed dispatch status.',priority:'HIGH',origin:'CUSTOMER_STATED',basis:'Exact source',evidence:[{documentId:'DOC_01',sectionId:'SRC_01',excerpt:'Staff review disputed dispatch status.',relation:'DIRECT'}],dependencyRefs:[],assumptionRefs:[],questionRefs:[]};
 const output={kind:'Analysis',requirements:[r],assumptions:[],questions:[],context:[],conflicts:[{topic:'Dispatch authority',claims}]};
 let response:any={...output,conflicts:[]};
 const fetchMock=vi.fn(async(_url:string,options:any)=>new Response(JSON.stringify({message:{content:JSON.stringify(response)}}),{status:200}));
 vi.stubGlobal('fetch',fetchMock);
 await expect(c.analyze(s.id,{expectedRevision:s.revision})).rejects.toThrow(/each active source/i);expect(await repo.load(s.id)).toEqual(s);
 response={...output,conflicts:[{topic:'Dispatch authority',claims:[claims[0],{...claims[1],excerpt:'Fabricated WMS statement'}]}]};
 await expect(c.analyze(s.id,{expectedRevision:s.revision})).rejects.toThrow(/excerpt/i);expect(await repo.load(s.id)).toEqual(s);
 response=output;s=await c.analyze(s.id,{expectedRevision:s.revision});
 const request=JSON.parse(fetchMock.mock.calls.at(-1)![1].body);
 expect(fetchMock.mock.calls.at(-1)![0]).toBe('http://127.0.0.1:11434/api/chat');
 expect(JSON.parse(request.messages[1].content).map((x:any)=>x.documentId)).toEqual(['DOC_01','DOC_01','DOC_02','DOC_02']);
 expect(s.sourceReconciliations!.at(-1)!.conflicts[0]!.origin).toBe('MODEL_PROPOSED');
 s=await reviewItems(c,s);await expect(c.approve(s.id,{expectedRevision:s.revision})).rejects.toThrow();
 }finally{vi.unstubAllEnvs();vi.unstubAllGlobals();await rm(dir,{recursive:true,force:true});}
});

import { readFileSync } from 'node:fs';
it('replays the real DeepSeek two-document result; linked authority question closes only on explicit human decision',async()=>{
 const evidence=JSON.parse(readFileSync(new URL('../../docs/pilot/multidoc-live-evidence.json',import.meta.url),'utf8'));
 const dir=await mkdtemp(join(tmpdir(),'multi-replay-'));try{
 const repo=new JsonSessionRepository(dir),c=new ScopeCommands(repo,undefined,async()=>({output:JSON.parse(evidence.finalContent),metadata:{provider:'Archived live DeepSeek (offline)',mode:'LIVE',model:'DeepSeek-V4.1-Flash'}}));
 let s=await new SessionCommands(repo).create({customerName:'Fictional retailer',opportunityName:'Reconcile',providerMode:'PILOT'});
 for(const [i,d] of evidence.fixture.entries())s=await c.saveInput(s.id,{expectedRevision:s.revision,...d,inputKind:'PASTED_TEXT',sanitized:true,sourceAction:i?'APPEND':'REPLACE'});
 s=await c.analyze(s.id,{expectedRevision:s.revision});
 const conflict=s.sourceReconciliations!.at(-1)!.conflicts[0]!;
 expect(conflict.claims.map(x=>x.documentId)).toEqual(['DOC_01','DOC_02']);
 expect(s.questions.Q_01!.status).toBe('OPEN');
 s=await c.resolveConflict(s.id,conflict.id,{expectedRevision:s.revision,selectedIndex:1,reviewer:'Synthetic reviewer',rationale:'Fictional authority verified.',requirementType:'DATA',questionIds:['Q_01']});
 const decision=s.sourceReconciliations!.at(-1)!.conflicts[0]!.decision!;
 expect(s.questions.Q_01!.status).toBe('ANSWERED');
 expect(s.questions.Q_01!.answer!.text).toBe(conflict.claims[1]!.excerpt);
 expect(s.requirements[decision.requirementId]!.questionIds).toContain('Q_01');
 expect(s.questions.Q_01!.review).toBe('DRAFT');
 s=await c.reviewSources(s.id,{expectedRevision:s.revision,reviewer:'Synthetic reviewer',note:'Compared documents.',confirmed:true});
 s=await reviewItems(c,s);s=await c.approve(s.id,{expectedRevision:s.revision});
 // Direct alteration of the linked answer invalidates approval and cannot be approved in conflict with decision.
 s=await c.answerQuestion(s.id,'Q_01',{expectedRevision:s.revision,answer:{text:'ERP selected instead.',basis:'Manual edit',evidence:[]}});
 s=await c.review(s.id,'questions','Q_01',{expectedRevision:s.revision});
 await expect(c.approve(s.id,{expectedRevision:s.revision})).rejects.toThrow(/adjudicated question/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
it('false-positive conflicts may be dismissed with explicit human justification without selecting a winner',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'multi-dismiss-'));vi.stubEnv('PILOT_LOCAL_MODEL','');try{
 const repo=new JsonSessionRepository(dir),c=new ScopeCommands(repo);let s=await populate(c,repo);
 s=await c.analyze(s.id,{expectedRevision:s.revision});
 s=await c.reportConflict(s.id,{expectedRevision:s.revision,topic:'False positive example',claims:[{documentId:'DOC_01',sectionId:'SRC_01',excerpt:'Staff review disputed dispatch status.',relation:'CONTEXT'},{documentId:'DOC_02',sectionId:'SRC_03',excerpt:'Only assigned supervisors approve dispatch exceptions.',relation:'CONTEXT'}]});
 s=await c.dismissConflict(s.id,'CF_01',{expectedRevision:s.revision,reviewer:'R1',rationale:'Review and approval are complementary actions, not contradictory.'});
 expect(s.sourceReconciliations!.at(-1)!.conflicts[0]!.dismissal!.reviewer).toBe('R1');expect(Object.values(s.requirements).every(r=>r.inclusion==='INCLUDED')).toBe(true);
 await expect(c.resolveConflict(s.id,'CF_01',{expectedRevision:s.revision,selectedIndex:0,reviewer:'R1',rationale:'Invalid',requirementType:'FR'})).rejects.toThrow();
 s=await c.reviewSources(s.id,{expectedRevision:s.revision,reviewer:'R1',note:'Reviewed both documents.',confirmed:true});
 expect(s.sourceReconciliations!.at(-1)!.reviewHistory).toHaveLength(1);
 }finally{vi.unstubAllEnvs();await rm(dir,{recursive:true,force:true});}
});
