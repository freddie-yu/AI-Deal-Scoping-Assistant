import { z } from 'zod';
import { AnalysisProposalSchema } from '../src/domain/analysis.js';
import { analysisPrompt } from '../src/ai/analysis-prompt.js';
import { boundedRequest, readProviderResponse, type ProviderAttempt } from '../src/ai/bounded-provider.js';
import { ProviderError } from '../src/application/errors.js';
import { readFileSync, writeFileSync } from 'node:fs';
const base='https://developer.amd.com.cn/radeon/api/v1';
const cases=JSON.parse(readFileSync(new URL(process.env.DEAL_SUITE==='heldout'?'./heldout-cases.json':'./cases.json',import.meta.url),'utf8'));
let key='', model='', runId='';
export function installKey(value:string){if(!/^rc-[A-Za-z0-9_-]{10,}$/.test(value))throw Error('Invalid API key format');key=value;}
export function clearKey(){key='';}
export function select(m:string,id:string){model=m;runId=id;}
export async function getAMD(path:string){
  if(!['/models','/usage'].includes(path)) throw Error('Invalid path');
  const res=await fetch(base+path,{headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error('AMD '+path+' HTTP '+res.status);return res.json();
}
export async function amdEval(documentId:string,sections:{id:string,text:string}[]){
  if((!key && process.env.DEAL_REPLAY!=='1')||!model||!cases.some((c:any)=>JSON.stringify(c.lines)===JSON.stringify(sections.map(s=>s.text))))throw new ProviderError('Only preregistered synthetic fixtures are allowed in this evaluation.');
  if(process.env.DEAL_REPLAY==='1'){
    if(!/^[a-z0-9-]+$/.test(process.env.DEAL_REPLAY_DIR??'evidence'))throw Error('Invalid replay directory');
    const original=JSON.parse(readFileSync(new URL('./'+(process.env.DEAL_REPLAY_DIR??'evidence')+'/'+runId+'.json',import.meta.url),'utf8'));
    return {output:JSON.parse(original.response.choices[0].message.content),metadata:{provider:'Archived AMD response replay',mode:'LIVE' as const,model}};
  }
  const schema=z.toJSONSchema(AnalysisProposalSchema);
  const prompt=analysisPrompt(documentId);
  const request={model,stream:false,temperature:0,max_tokens:2300,reasoning_effort:'none',response_format:{type:'json_object'},messages:[{role:'system',content:prompt+'\nJSON schema: '+JSON.stringify(schema)},{role:'user',content:JSON.stringify(sections)}]};
  const start=Date.now(); let record:any={id:runId,model,request:{...request},startedAt:new Date().toISOString()};
  try{
    const attempts:ProviderAttempt[]=[];record.attempts=attempts;
    const r=await boundedRequest(async signal=>{
      const response=await fetch(base+'/chat/completions',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(request),signal});
      return readProviderResponse(response);
    },{budgetMs:90000,attempts});
    record.httpStatus=r.status;
    record.headers=Object.fromEntries([...r.headers].filter(([k])=>/^(x-ratelimit|retry-after|x-request-id|request-id)/i.test(k)));
    const body=r.body as any; record.response=body;
    if(r.status<200||r.status>=300)throw Error('AMD HTTP '+r.status+'; bounded retry exhausted or deadline too short');
    const text=body.choices?.[0]?.message?.content;
    if(typeof text!=='string')throw Error('No completion content');
    // Deliberately no repair or markdown stripping: evaluate actual schema adherence.
    let output=JSON.parse(text);
    return {output,metadata:{provider:'AMD Token Factory (synthetic evaluation only)',mode:'LIVE' as const,model}};
  }catch(e){record.failure=e instanceof Error?e.message:'Provider failed';throw new ProviderError(record.failure);}
  finally{
    record.durationMs=Date.now()-start;
    if(key) record=JSON.parse(JSON.stringify(record).split(key).join('[REDACTED]'));
    writeFileSync(new URL('./'+(process.env.DEAL_EVIDENCE_DIR??'green-v1')+'/'+runId+'.json',import.meta.url),JSON.stringify(record,null,2));
  }
}
