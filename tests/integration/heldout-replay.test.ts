import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { ScopeCommands } from '../../src/application/scope.js';
import { SessionCommands } from '../../src/application/sessions.js';
import { JsonSessionRepository } from '../../src/persistence/json-repository.js';

type Fixture={id:string;title:string;lines:string[];required:[number,string][]};
type Recorded={fixture:string;applicationAccepted:boolean;finalContent:string|null;transportError?:string;};
// Gold cases were preregistered before inference. Archived outputs are now regression
// material; CI never calls AMD, and does not claim a new live-model benchmark.
const fixtures:Fixture[]=JSON.parse(readFileSync(new URL('../../evaluation/heldout-cases.json',import.meta.url),'utf8'));
const evidence:{cases:Recorded[]}=JSON.parse(readFileSync(new URL('../../docs/pilot/heldout-evidence.json',import.meta.url),'utf8'));
describe('archived real-model outputs replay offline',()=>{
 for(const recorded of evidence.cases) it(recorded.fixture,async()=>{
  const f=fixtures.find(v=>v.id===recorded.fixture)!;
  const dir=await mkdtemp(join(tmpdir(),'heldout-replay-'));
  try{
   const repo=new JsonSessionRepository(dir);
   const scope=new ScopeCommands(repo,undefined,async()=>{
    if(recorded.finalContent===null)throw Error(recorded.transportError??'Recorded provider failure');
    return {output:JSON.parse(recorded.finalContent),metadata:{provider:'Archived real-model output (offline replay)',mode:'LIVE',model:'DeepSeek-V4.1-Flash'}};
   });
   let s=await new SessionCommands(repo).create({customerName:'Fictional case',opportunityName:f.title,providerMode:'PILOT'});
   s=await scope.saveInput(s.id,{expectedRevision:s.revision,title:f.title,text:f.lines.join('\n'),inputKind:'PASTED_TEXT',sanitized:true});
   if(!recorded.applicationAccepted){
    await expect(scope.analyze(s.id,{expectedRevision:s.revision})).rejects.toThrow();
    expect(await repo.load(s.id)).toEqual(s);
    return;
   }
   s=await scope.analyze(s.id,{expectedRevision:s.revision});
   expect(Object.values(s.requirements).length).toBeGreaterThan(0);
   await expect(scope.approve(s.id,{expectedRevision:s.revision})).rejects.toThrow();
   for(const collection of ['requirements','assumptions','questions'] as const)
    for(const item of Object.values(s[collection]))s=await scope.review(s.id,collection,item.id,{expectedRevision:s.revision});
   s=await scope.approve(s.id,{expectedRevision:s.revision});
   expect(await repo.load(s.id)).toEqual(s);
  }finally{await rm(dir,{recursive:true,force:true});}
 });
});
