import { describe, expect, it } from 'vitest';
import { assertAtomicClarifications } from '../../src/ai/clarification-policy.js';
import { boundedRequest, readProviderResponse, retryDelay, type ProviderAttempt } from '../../src/ai/bounded-provider.js';
import type { AnalysisProposal } from '../../src/domain/analysis.js';
const proposal=(...questions:string[])=>({questions:questions.map(question=>({question}))} as Pick<AnalysisProposal,'questions'>);
describe('atomic clarification guard (known budget/delivery conjunction)',()=>{
 it('rejects the actual observed merged question and bilingual variants',()=>{
  for(const q of ['该项目的预算和交付日期是什么？','What are the budget and delivery date?','What is the delivery deadline and funding?','预算、交付时间是多少？']) expect(()=>assertAtomicClarifications(proposal(q))).toThrow(/separate questions/);
 });
 it('accepts separate questions and does not split a contextual mention',()=>{
  expect(()=>assertAtomicClarifications(proposal('项目预算是多少？','交付日期是什么？','What budget is needed to meet the delivery date?','How many concurrent users?'))).not.toThrow();
 });
});
describe('bounded provider transport',()=>{
 it('honors Retry-After then returns successful response, records both attempts',async()=>{
  let time=0; const attempts:ProviderAttempt[]=[]; const waits:number[]=[];let calls=0;
  const result=await boundedRequest(async()=>{time+=100;return ++calls===1?{status:429,headers:new Headers({'Retry-After':'6'}),body:null}:{status:200,headers:new Headers(),body:{ok:true}};},{budgetMs:90000,attempts,now:()=>time,sleep:async ms=>{waits.push(ms);time+=ms}});
  expect(result.status).toBe(200);expect(waits).toEqual([6000]);expect(attempts.map(a=>a.status)).toEqual([429,200]);expect(time).toBe(6200);
 });
 it('stops after two transient errors, and does not retry nontransient failures',async()=>{
  for(const status of [503,429,401,400]){let calls=0;const attempts:ProviderAttempt[]=[];const out=await boundedRequest(async()=>{calls++;return {status,headers:new Headers(),body:null}},{budgetMs:90000,attempts,sleep:async()=>{}});expect(out.status).toBe(status);expect(calls).toBe(status>=429&&status!==401?2:1);}
 });
 it('does not retry if Retry-After cannot fit in deadline; accepts date and seconds',async()=>{
  const attempts:ProviderAttempt[]=[];let calls=0;const out=await boundedRequest(async()=>{calls++;return {status:429,headers:new Headers({'Retry-After':'120'}),body:null}},{budgetMs:90000,attempts,sleep:async()=>{throw Error('must not sleep')}});expect(out.status).toBe(429);expect(calls).toBe(1);expect(retryDelay('Thu, 01 Jan 1970 00:00:06 GMT',0)).toBe(6000);
 });
 it('aborts an unresponsive transport within deadline and does not duplicate request',async()=>{
  let calls=0;const attempts:ProviderAttempt[]=[];await expect(boundedRequest(async signal=>{calls++;return new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));},{budgetMs:20,attempts})).rejects.toThrow(/deadline/);expect(calls).toBe(1);expect(attempts[0]?.error).toBe('deadline');
 });
});

it('preserves an explicit non-JSON gateway 503 and does not accept malformed HTTP 200',async()=>{
 const out=await readProviderResponse(new Response('<html>gateway unavailable</html>',{status:503,headers:{'Retry-After':'3'}}));
 expect(out.status).toBe(503);expect(out.headers.get('Retry-After')).toBe('3');
 await expect(readProviderResponse(new Response('not json',{status:200}))).rejects.toThrow();
});
