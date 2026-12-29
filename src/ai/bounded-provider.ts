/** One bounded retry on explicit transient service responses. No retry after ambiguous timeout. */
export type ProviderAttempt = { status?: number; durationMs: number; retryAfterMs?: number; error?: string };
export function retryDelay(value: string|null, now: number): number {
 if (value && /^\d+(?:\.\d+)?$/.test(value.trim())) return Math.max(0,Number(value)*1000);
 const when=value?Date.parse(value):NaN;
 return Number.isFinite(when)?Math.max(0,when-now):2000;
}
export async function boundedRequest<T>(
 request:(signal:AbortSignal)=>Promise<{status:number; headers:Headers; body:T}>,
 options:{budgetMs:number;attempts:ProviderAttempt[]; sleep?:(ms:number)=>Promise<void>;now?:()=>number}
):Promise<{status:number;headers:Headers;body:T}> {
 const now=options.now??Date.now;
 const sleep=options.sleep??(ms=>new Promise<void>(r=>setTimeout(r,ms)));
 const deadline=now()+options.budgetMs;
 for(let i=0;i<2;i++){
   const remaining=deadline-now();
   if(remaining<=0)throw Error('Model response deadline exceeded');
   const start=now();
   const signal=AbortSignal.timeout(Math.max(1,Math.ceil(remaining)));
   let res:{status:number;headers:Headers;body:T};
   try{res=await request(signal);}
   catch(e){options.attempts.push({durationMs:now()-start,error:signal.aborted?'deadline': 'transport'});throw Error(signal.aborted?'Model response deadline exceeded; no automatic retry after an ambiguous timeout.':'Model transport failed; no automatic duplicate request.');}
   if(signal.aborted||now()>deadline){options.attempts.push({status:res.status,durationMs:now()-start,error:'deadline'});throw Error('Model response deadline exceeded');}
   const entry:ProviderAttempt={status:res.status,durationMs:now()-start};options.attempts.push(entry);
   if((res.status!==429&&res.status!==503)||i===1)return res;
   const delay=Math.max(1000,retryDelay(res.headers.get('Retry-After'),now()));
   entry.retryAfterMs=delay;
   // Preserve a useful response window, never retry before Retry-After.
   if(delay+10000>=deadline-now())return res;
   await sleep(delay);
 }
 throw Error('Model response deadline exceeded');
}

/** Preserve transient HTTP status even if a gateway sends HTML instead of JSON. */
export async function readProviderResponse(response:Response):Promise<{status:number;headers:Headers;body:unknown}> {
 let body:unknown;
 try { body=await response.json(); }
 catch(e) { if(response.ok)throw e; body={error:'Non-JSON HTTP error body omitted'}; }
 return {status:response.status,headers:response.headers,body};
}
