import { it, expect, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonSessionRepository } from '../../src/persistence/json-repository.js';
import { SessionCommands } from '../../src/application/sessions.js';
import { ScopeCommands } from '../../src/application/scope.js';
import { EstimationCommands } from '../../src/application/estimation.js';
import { QualityCommands } from '../../src/application/quality.js';
import { ExportCommands } from '../../src/application/export.js';
import { generateAndAccept } from '../helpers/phase2.js';
const source = 'BR | HIGH | Reduce time spent checking fulfillment orders.\nFR | HIGH | A reviewer verifies each order exception.\nINT | MEDIUM | Exchange order status with the inventory system.\nDATA | MEDIUM | Store the order reference and exception status.\nSEC | HIGH | Restrict exception access to assigned reviewers.\nQ | HIGH | Which system owns the canonical order status?';
it('new sanitized case: exact anchors, approval, reference design, no invented vendor or rates', async () => {
 const dir=await mkdtemp(join(tmpdir(),'pilot-')); const repo=new JsonSessionRepository(dir);
 vi.stubEnv('PILOT_LOCAL_MODEL','');
 try {
 const scope=new ScopeCommands(repo); let s=await new SessionCommands(repo).create({customerName:'Company A',opportunityName:'Order exception pilot',providerMode:'PILOT'});
 s=await scope.saveInput(s.id,{expectedRevision:s.revision,title:'Sanitized worksheet',text:source,inputKind:'PASTED_TEXT',sanitized:true});
 s=await scope.analyze(s.id,{expectedRevision:s.revision});
 expect(Object.values(s.requirements)).toHaveLength(5);
 expect(Object.values(s.generationRuns)[0]?.mode).toBe('DETERMINISTIC');
 expect(s.questions.Q_01?.question).toContain('canonical order');
 await expect(scope.approve(s.id,{expectedRevision:s.revision})).rejects.toThrow();
 for(const collection of ['requirements','assumptions','questions'] as const) for(const item of Object.values(s[collection])) s=await scope.review(s.id,collection,item.id,{expectedRevision:s.revision});
 s=await scope.approve(s.id,{expectedRevision:s.revision});
 for(const op of ['prd-scope','architecture','strategies','delivery'] as const) s=await generateAndAccept(repo,s,op);
 expect(JSON.stringify(s.artifactSections)).not.toContain('Billing API');
 const e=new EstimationCommands(repo);s=await e.prepare(s.id,{expectedRevision:s.revision});
 expect(s.configuration.entries['rates.E']).toMatchObject({value:{state:'UNRESOLVED'}});
 s=await e.review(s.id,{expectedRevision:s.revision,confirmed:true});
 s=await e.calculate(s.id,{expectedRevision:s.revision});
 s=await new QualityCommands(repo).evaluate(s.id,{expectedRevision:s.revision});
 const ex=new ExportCommands(repo);let p=await ex.preview(s.id);
 expect(p.markdown).toContain('PILOT: sanitized input');
 expect(p.markdown).toContain('Reduce time spent checking fulfillment orders');
 expect(p.gate.issues.filter(i=>i.blocking)).toEqual([]);
 expect(p.gate.status).toBe('REVIEW_REQUIRED');
 await ex.acknowledge(s.id,{expectedRevision:s.revision,snapshotHash:p.snapshotHash,confirmed:true});
 p=await ex.preview(s.id); const exported=await ex.download(s.id,{expectedRevision:s.revision,snapshotHash:p.snapshotHash});
 expect(exported.receipt.fileHash).toBe(p.fileHash);
 expect((await repo.load(s.id)).providerMode).toBe('PILOT');
 } finally {vi.unstubAllEnvs();await rm(dir,{recursive:true,force:true});}
},120000);
it('rejects untagged intake without mutating requirements',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pilot-'));const repo=new JsonSessionRepository(dir);vi.stubEnv('PILOT_LOCAL_MODEL','');
 try{let s=await new SessionCommands(repo).create({customerName:'A',opportunityName:'B',providerMode:'PILOT'});const c=new ScopeCommands(repo);
 s=await c.saveInput(s.id,{expectedRevision:s.revision,title:'Input',text:'FR | HIGH | Review case.\nUnclassified material.',inputKind:'PASTED_TEXT',sanitized:true});
 await expect(c.analyze(s.id,{expectedRevision:s.revision})).rejects.toThrow(/tagged statement/);
 expect(Object.keys((await repo.load(s.id)).requirements)).toHaveLength(0);
 }finally{vi.unstubAllEnvs();await rm(dir,{recursive:true,force:true});}
});
it('local model adapter uses loopback, validates citations, and fails closed',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pilot-'));const repo=new JsonSessionRepository(dir);
 vi.stubEnv('PILOT_LOCAL_MODEL','test-local-model');
 try {
 const c=new ScopeCommands(repo);let s=await new SessionCommands(repo).create({customerName:'A',opportunityName:'B',providerMode:'PILOT'});
 const input={expectedRevision:s.revision,title:'Source',text:'Review the order exception.',inputKind:'PASTED_TEXT'};
 await expect(c.saveInput(s.id,input)).rejects.toThrow(/sanitization/i);
 await expect(c.saveInput(s.id,{...input,sanitized:true,text:'Reach test@example.com'})).rejects.toThrow(/placeholder/);
 s=await c.saveInput(s.id,{...input,sanitized:true});
 const doc=s.documents[s.activeSourceIds[0]!]!;
 const output={kind:'Analysis',requirements:[{type:'FR',description:'Review the order exception.',priority:'HIGH',origin:'CUSTOMER_STATED',basis:'Source',evidence:[{documentId:doc.id,sectionId:doc.sectionIds[0],excerpt:'Review the order exception.',relation:'DIRECT'}],dependencyRefs:[],assumptionRefs:[],questionRefs:[]}],assumptions:[],questions:[],context:[]};
 const mock=vi.fn(async(_url: string,_options: unknown)=>new Response(JSON.stringify({message:{content:JSON.stringify({...output,requirements:[{...output.requirements[0],description:'Invented claim.'}]})}}),{status:200}));vi.stubGlobal('fetch',mock);
 await expect(c.analyze(s.id,{expectedRevision:s.revision})).rejects.toThrow(/direct evidence/);
 expect((await repo.load(s.id)).revision).toBe(s.revision);
 mock.mockImplementation(async()=>new Response(JSON.stringify({message:{content:JSON.stringify(output)}}),{status:200}));
 s=await c.analyze(s.id,{expectedRevision:s.revision});
 expect(mock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:11434/api/chat');
 expect(Object.values(s.generationRuns)[0]).toMatchObject({mode:'LIVE',model:'test-local-model'});
 }finally{vi.unstubAllGlobals();vi.unstubAllEnvs();await rm(dir,{recursive:true,force:true});}
});
it('local provider retries an explicit 503 inside the original deadline, no remote fallback',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pilot-retry-'));const repo=new JsonSessionRepository(dir);vi.stubEnv('PILOT_LOCAL_MODEL','test-local-model');
 try{
  const c=new ScopeCommands(repo);let s=await new SessionCommands(repo).create({customerName:'A',opportunityName:'B',providerMode:'PILOT'});
  const statement='Review the order exception.';
  s=await c.saveInput(s.id,{expectedRevision:s.revision,title:'Source',text:statement,inputKind:'PASTED_TEXT',sanitized:true});
  const doc=s.documents[s.activeSourceIds[0]!]!;
  const output={kind:'Analysis',requirements:[{type:'FR',description:statement,priority:'HIGH',origin:'CUSTOMER_STATED',basis:'Source',evidence:[{documentId:doc.id,sectionId:doc.sectionIds[0],excerpt:statement,relation:'DIRECT'}],dependencyRefs:[],assumptionRefs:[],questionRefs:[]}],assumptions:[],questions:[],context:[]};
  let calls=0;
  const mock=vi.fn(async(_url:string,_options:unknown)=>++calls===1?new Response('busy',{status:503,headers:{'Retry-After':'0'}}):new Response(JSON.stringify({message:{content:JSON.stringify(output)}}),{status:200}));
  vi.stubGlobal('fetch',mock);
  s=await c.analyze(s.id,{expectedRevision:s.revision});
  expect(calls).toBe(2);expect(mock.mock.calls.every(call=>call[0]==='http://127.0.0.1:11434/api/chat')).toBe(true);expect(Object.values(s.requirements)).toHaveLength(1);
 }finally{vi.unstubAllGlobals();vi.unstubAllEnvs();await rm(dir,{recursive:true,force:true});}
});
