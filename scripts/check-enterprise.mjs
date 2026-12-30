// Requires a disposable PostgreSQL database named deal_test and admin URL.
// No external service, existing application database, or production credentials.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {request} from 'node:https';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
const adminUrl=process.env.TEST_DATABASE_ADMIN_URL;
if(!adminUrl||new URL(adminUrl).pathname!=='/deal_test'||!['127.0.0.1','localhost'].includes(new URL(adminUrl).hostname))throw Error('Use only a disposable local deal_test PostgreSQL instance.');
const admin=new Pool({connectionString:adminUrl});
const runtimeName='deal_runtime_'+randomBytes(6).toString('hex'),runtimePassword=randomBytes(32).toString('hex');
const runtimeUrl=new URL(adminUrl);runtimeUrl.username=runtimeName;runtimeUrl.password=runtimePassword;
const tmp=await mkdtemp(join(tmpdir(),'deal-enterprise-'));
const key=join(tmp,'key.pem'),cert=join(tmp,'cert.pem'),children=new Set();
const password=Object.fromEntries(['owner','editor','reviewer','viewer','outsider'].map(u=>[u,randomBytes(32).toString('hex')]));
let ca, origin, otherOrigin, runtime;
const digest=s=>createHash('sha256').update(s).digest('hex');
async function reserve(){const r=createServer();await new Promise(resolve=>r.listen(0,'127.0.0.1',resolve));const port=r.address().port;await new Promise(resolve=>r.close(resolve));return 'https://127.0.0.1:'+port;}
async function stop(child){if(child.exitCode===null&&child.signalCode===null)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Server stop timeout'));},15000);child.once('exit',()=>{clearTimeout(timer);resolve();});child.kill('SIGTERM');});children.delete(child);}
async function call(path,{method='GET',body,cookie,originHeader,at=origin,host}={}){
 const payload=body===undefined?undefined:JSON.stringify(body);
 return new Promise((resolve,reject)=>{
  const headers={...(cookie?{Cookie:cookie}:{}),...(originHeader!==undefined?{Origin:originHeader}:method==='GET'?{}:{Origin:at}),...(host?{Host:host}:{}),...(payload===undefined?{}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)})};
  const req=request(at+path,{method,ca,headers,timeout:20000},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{const text=Buffer.concat(chunks).toString('utf8');let json;try{json=JSON.parse(text)}catch{}resolve({status:res.statusCode,headers:res.headers,text,json});});});
  req.on('error',reject);req.on('timeout',()=>req.destroy(Error('HTTPS timeout')));req.end(payload);
 });
}
async function expect(path,opts,status){const r=await call(path,opts);assert.equal(r.status,status,path+': '+(r.json?.error?.message??r.status));return r;}
async function start(at){
 const child=spawn(process.execPath,['dist/server/server/main.js'],{env:{...process.env,APP_MODE:'enterprise',NODE_ENV:'production',APP_ORIGIN:at,APP_BIND:'127.0.0.1',TLS_CERT_FILE:cert,TLS_KEY_FILE:key,DATABASE_URL:runtimeUrl.href,DB_LOCAL_PLAINTEXT:'1',PILOT_LOCAL_MODEL:''},stdio:['ignore','ignore','pipe']});children.add(child);
 let err='';child.stderr.on('data',c=>err+=String(c));
 for(let i=0;i<120;i++){if(child.exitCode!==null)throw Error('Startup failed: '+err);try{if((await call('/api/health',{at})).status===401)return child;}catch{}await delay(100);}
 throw Error('Server not ready: '+err);
}
let schemaCreated=false;
try{
 const existing=await admin.query("SELECT 1 FROM pg_namespace WHERE nspname='deal'");
 assert.equal(existing.rowCount,0,'Disposable database must start empty.');
 console.log('Testing real PostgreSQL '+(await admin.query('SHOW server_version')).rows[0].server_version);
 await admin.query(`CREATE ROLE "${runtimeName}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD '${runtimePassword}'`);
 execFileSync(process.execPath,['scripts/enterprise-admin.mjs','migrate',runtimeName],{env:{...process.env,DATABASE_ADMIN_URL:adminUrl,DB_LOCAL_PLAINTEXT:'1'},stdio:'pipe'});schemaCreated=true;
 for(const [name,p] of Object.entries(password))await admin.query('INSERT INTO deal.users(username,password_hash) VALUES ($1,$2)',[name,digest(p)]);
 runtime=new Pool({connectionString:runtimeUrl.href});
 // Runtime can append but cannot falsify audit history, modify identities or create schema objects.
 for(const sql of ["UPDATE deal.audit SET actor='forged'","DELETE FROM deal.audit","TRUNCATE deal.audit","UPDATE deal.users SET active=false","CREATE TABLE deal.forged(id int)"])await assert.rejects(runtime.query(sql),e=>e.code==='42501');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});ca=await readFile(cert);
 origin=await reserve();otherOrigin=await reserve();let app=await start(origin);const app2=await start(otherOrigin);
 await expect('/api/sessions',{},401);await expect('/api/auth/login',{method:'POST',body:{username:'owner',password:'wrong'}},401);
 await expect('/api/auth/login',{method:'POST',originHeader:'https://evil.example',body:{username:'owner',password:password.owner}},403);
 const cookies={};for(const [username,p] of Object.entries(password)){
  const r=await expect('/api/auth/login',{method:'POST',body:{username,password:p}},200);
  const set=r.headers['set-cookie'][0];assert.match(set,/HttpOnly/);assert.match(set,/Secure/);assert.match(set,/SameSite=Strict/);assert.match(set,/Path=\//);cookies[username]=set.split(';')[0];
 }
 const opts=(who,method='GET',body,extra={})=>({method,cookie:cookies[who],body,...extra});
 await expect('/api/ready',opts('owner'),200);
 await expect('/api/sessions/seed',opts('owner','POST',{seedId:'modernization'}),403);
 await expect('/api/sessions',opts('owner','POST',{customerName:'Synthetic',opportunityName:'demo',providerMode:'MOCK'}),400);
 let s=(await expect('/api/sessions',opts('owner','POST',{customerName:'Fictional A',opportunityName:'Dispatch reconciliation',providerMode:'PILOT'}),201)).json;
 const id=s.id,base='/api/sessions/'+id;
 const get=async(who='owner',path='')=>(await expect(base+path,opts(who),200)).json;
 const post=async(who,path,body={},status=200)=>{const r=await expect(base+'/'+path,opts(who,'POST',{expectedRevision:s.revision,...body}),status);if(status===200)s=r.json;return r;};
 await expect(base,opts('outsider'),404);
 assert.deepEqual((await expect('/api/sessions',opts('outsider'),200)).json,[]);
 for(const role of ['editor','reviewer','viewer'])await expect(base+'/members',opts('owner','POST',{username:role,role}),200);
 await expect(base+'/members',opts('editor','POST',{username:'outsider',role:'viewer'}),403);
 await expect(base+'/audit',opts('viewer'),403);
 await expect(base+'/input',opts('viewer','POST',{expectedRevision:s.revision,title:'Blocked',text:'FR | HIGH | Blocked',inputKind:'PASTED_TEXT',sanitized:true}),403);
 await expect(base+'/input',opts('reviewer','POST',{expectedRevision:s.revision,title:'Blocked',text:'FR | HIGH | Blocked',inputKind:'PASTED_TEXT',sanitized:true}),403);
 // Two independent server processes share PostgreSQL; no in-memory write lock.
 const edits=['Sales','Alternate'].map((title,i)=>call(base+'/input',opts('editor','POST',{expectedRevision:s.revision,title,text:'FR | HIGH | Staff review disputed dispatch status.\nDATA | HIGH | ERP is authoritative for dispatch status.',inputKind:'PASTED_TEXT',sanitized:true},{at:i?otherOrigin:origin})));
 const race=await Promise.all(edits);assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);s=await get();
 assert.equal(s.revision,2);
 const auditBefore=(await get('owner','/audit')).length;
 // Inject an audit insert fault as migration administrator, not runtime. Data write must roll back too.
 await admin.query("CREATE FUNCTION deal.test_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='input' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END $$; CREATE TRIGGER test_fail BEFORE INSERT ON deal.audit FOR EACH ROW EXECUTE FUNCTION deal.test_fail_audit()");
 await post('editor','input',{title:'Rollback',text:'FR | HIGH | Must not persist.',inputKind:'PASTED_TEXT',sanitized:true,sourceAction:'APPEND'},500);
 assert.equal((await get()).revision,s.revision);assert.equal((await get('owner','/audit')).length,auditBefore);
 await admin.query('DROP TRIGGER test_fail ON deal.audit; DROP FUNCTION deal.test_fail_audit()');
 await post('editor','input',{title:'Warehouse',text:'SEC | HIGH | Only assigned supervisors approve dispatch exceptions.\nDATA | HIGH | WMS is authoritative for dispatch status.',inputKind:'PASTED_TEXT',sanitized:true,sourceAction:'APPEND'});
 const lock=await admin.connect();
 try{await lock.query('SELECT pg_advisory_lock(417,901)');await post('editor','analyze',{},429);}finally{await lock.query('SELECT pg_advisory_unlock(417,901)');lock.release();}
 await post('editor','analyze');assert.deepEqual(s.activeSourceIds,['DOC_01','DOC_02']);
 await post('owner','approve',{},403);await post('editor','approve',{},403);
 // Changing an editor into a reviewer cannot bypass separation of duties.
 await expect(base+'/members',opts('owner','POST',{username:'editor',role:'reviewer'}),200);
 await post('editor','requirements/FR_01/review',{},403);
 await expect(base+'/members',opts('owner','POST',{username:'editor',role:'editor'}),200);
 for(const kind of ['requirements','assumptions','questions'])for(const r of Object.values(s[kind]))await post('reviewer',kind+'/'+r.id+'/review');
 await post('reviewer','approve',{},400);
 await post('editor','conflicts',{topic:'Dispatch authority',claims:[{documentId:'DOC_01',sectionId:'SRC_02',excerpt:'ERP is authoritative for dispatch status.',relation:'CONTEXT'},{documentId:'DOC_02',sectionId:'SRC_04',excerpt:'WMS is authoritative for dispatch status.',relation:'CONTEXT'}]});
 await post('reviewer','conflicts/CF_01/resolve',{selectedIndex:1,reviewer:'forged alias',rationale:'Synthetic exercise confirms WMS.',requirementType:'DATA'});
 assert.equal(s.requirements.DATA_01.inclusion,'EXCLUDED');
 assert.equal(s.sourceReconciliations.at(-1).conflicts.find(c=>c.id==='CF_01').decision.reviewer,'reviewer');
 await post('reviewer','sources/review',{reviewer:'forged alias',note:'Compared both source documents.',confirmed:true});
 for(const kind of ['requirements','assumptions','questions'])for(const r of Object.values(s[kind]).filter(r=>r.lifecycle==='ACTIVE'&&r.review!=='REVIEWED'))await post('reviewer',kind+'/'+r.id+'/review');
 await post('reviewer','approve');
 for(const operation of ['prd-scope','architecture','strategies','delivery']){
  await post('editor','generate',{operation});const run=Object.values(s.generationRuns).at(-1);
  for(const p of run.proposals)await post('reviewer','runs/'+run.id+'/sections/'+p.target.id+'/review',{decision:'ACCEPTED'});
 }
 await post('editor','estimate/prepare');await post('reviewer','estimate/review',{confirmed:true});await post('editor','estimate/calculate');await post('editor','quality/evaluate');
 let preview=await get('reviewer','/package');assert.equal(preview.gate.status,'REVIEW_REQUIRED');
 await post('reviewer','package/acknowledge',{snapshotHash:preview.snapshotHash,confirmed:true});
 preview=await get('reviewer','/package');
 await expect(base+'/package/export',opts('editor','POST',{expectedRevision:s.revision,snapshotHash:preview.snapshotHash}),403);
 const exported=await expect(base+'/package/export',opts('reviewer','POST',{expectedRevision:s.revision,snapshotHash:preview.snapshotHash}),200);
 assert.equal(digest(exported.text),exported.headers['x-content-sha256']);
 const saved=await get();assert.equal(saved.exportReceipts.at(-1).fileHash,exported.headers['x-content-sha256']);
 // Revocation takes effect on the second running server; no cached ACL.
 await expect(base+'/members/viewer',opts('owner','DELETE'),200);await expect(base,opts('viewer','GET',undefined,{at:otherOrigin}),404);
 await expect('/api/auth/logout',opts('editor','POST'),200);await expect(base,opts('editor','GET',undefined,{at:otherOrigin}),401);
 const trail=await get('owner','/audit');assert.ok(trail.some(a=>a.actor==='reviewer'&&a.action==='package.export'));assert.ok(trail.some(a=>a.actor==='reviewer'&&a.action==='conflicts.resolve'&&a.target==='CF_01'));assert.ok(trail.some(a=>a.actor==='owner'&&a.action==='member.revoke'));assert.ok(!JSON.stringify(trail).includes('WMS is authoritative'));
 await stop(app);await stop(app2);app=await start(origin);
 assert.deepEqual(await get(),saved);assert.deepEqual(await get('owner','/audit'),trail);
 // Admin rotation and deactivation revoke existing sessions, across any running process.
 const adminCmd=(...args)=>execFileSync(process.execPath,['scripts/enterprise-admin.mjs',...args],{env:{...process.env,DATABASE_ADMIN_URL:adminUrl,DB_LOCAL_PLAINTEXT:'1'},encoding:'utf8'});
 adminCmd('disable','reviewer');await expect(base,opts('reviewer'),401);
 adminCmd('enable','reviewer');await expect(base,opts('reviewer'),401);
 const rotated=adminCmd('rotate','reviewer').match(/Password: ([a-f0-9]{64})/)[1];
 await expect('/api/auth/login',{method:'POST',body:{username:'reviewer',password:password.reviewer}},401);
 await expect('/api/auth/login',{method:'POST',body:{username:'reviewer',password:rotated}},200);
 adminCmd('transfer',id,'outsider');await expect(base,opts('outsider'),200);await expect(base+'/audit',opts('owner'),403);
 await expect(base+'/audit',opts('outsider'),200);
 const disposable=(await expect('/api/sessions',opts('owner','POST',{customerName:'Fictional',opportunityName:'Delete verification',providerMode:'PILOT'}),201)).json;
 await expect('/api/sessions/'+disposable.id,opts('owner','DELETE',{expectedRevision:disposable.revision}),204);
 assert.equal((await admin.query('SELECT count(*)::int AS n FROM deal.cases WHERE id=$1',[disposable.id])).rows[0].n,0);
 assert.equal((await admin.query('SELECT count(*)::int AS n FROM deal.members WHERE case_id=$1',[disposable.id])).rows[0].n,0);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM deal.audit WHERE case_id=$1 AND action='case.delete'",[disposable.id])).rows[0].n,1);
 await stop(app);
 console.log('PASS enterprise real PostgreSQL: separate accounts, cookie and origin guards, case isolation, contributor/reviewer separation, authenticated adjudication, two-instance stale-write race, atomic audit rollback, export hash, revocation, logout and restart persistence.');
 // Optional CI snapshot restoration check uses this database after the test; use keep only in disposable fixture.
 if(process.env.TEST_KEEP_DATABASE==='1'){console.log('Snapshot verification case: '+id);schemaCreated=false;}
}finally{
 for(const child of children)await stop(child).catch(()=>{});
 await runtime?.end();
 if(schemaCreated){await admin.query('DROP SCHEMA deal CASCADE');await admin.query('DROP ROLE "'+runtimeName+'"');}
 await admin.end();await rm(tmp,{recursive:true,force:true});
}
