// Synthetic deployment acceptance. Uses an ephemeral certificate and verifies TLS normally.
// No external service, real case, paid API or persisted test credential.
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const tmp = await mkdtemp(join(tmpdir(), 'deal-private-check-'));
const data = join(tmp, 'data'), cert = join(tmp, 'cert.pem'), key = join(tmp, 'key.pem');
const password = randomBytes(32).toString('hex');
const digest = createHash('sha256').update(password).digest('hex');
const auth = 'Basic ' + Buffer.from('operator:' + password).toString('base64');
const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
const origin = 'https://127.0.0.1:' + port;
const children = new Set();
let ca;
const envFor = directory => ({ ...process.env, NODE_ENV:'production', APP_MODE:'private', APP_ORIGIN:origin, APP_BIND:'127.0.0.1', APP_OPERATOR:'operator', APP_PASSWORD_SHA256:digest, DATA_DIR:directory, TLS_KEY_FILE:key, TLS_CERT_FILE:cert, PILOT_LOCAL_MODEL:'' });
async function stop(child) {
  if (child.exitCode === null && child.signalCode === null) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Error('Server did not shut down cleanly')); }, 20000);
      child.once('exit', () => { clearTimeout(timer); resolve(); }); child.kill('SIGTERM');
    });
  }
  children.delete(child);
}
async function call(path, { method='GET', body, authorized=true, originHeader, host, token=auth }={}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve,reject) => {
    const headers = { ...(authorized ? { Authorization:token } : {}), ...(originHeader !== undefined ? { Origin:originHeader } : method === 'GET' ? {} : { Origin:origin }), ...(host ? { Host:host } : {}), ...(payload === undefined ? {} : { 'Content-Type':'application/json', 'Content-Length':Buffer.byteLength(payload) }) };
    const req = request(origin + path, { method, ca, headers, checkServerIdentity: (_name, presented) => checkServerIdentity('127.0.0.1', presented), timeout: 15000 }, res => {
      const chunks=[];res.on('data',ch=>chunks.push(ch));res.on('end',()=>{const text=Buffer.concat(chunks).toString('utf8');let json;try{json=JSON.parse(text)}catch{}resolve({status:res.statusCode,headers:res.headers,text,json});});
    });
    req.on('error',reject);req.on('timeout',()=>req.destroy(Error('HTTPS request timed out')));req.end(payload);
  });
}
async function start(directory) {
  const child=spawn(process.execPath,['dist/server/server/main.js'],{env:envFor(directory),stdio:['ignore','ignore','pipe']});children.add(child);
  let errors=''; child.stderr.on('data',chunk=>errors+=String(chunk));
  for(let i=0;i<150;i++) {
    if(child.exitCode!==null) throw Error('Private server failed to start: '+errors);
    try{if((await call('/api/ready')).status===200)return child;}catch{}
    await delay(100);
  }
  throw Error('Private server did not become ready: '+errors);
}
const expectStatus = async (path, options, status) => {
  const r=await call(path,options);assert.equal(r.status,status,r.json?.error?.message ?? path);return r;
};
try {
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});ca=await readFile(cert);
  const invalid=spawnSync(process.execPath,['dist/server/server/main.js'],{env:{...envFor(data),APP_PASSWORD_SHA256:''},encoding:'utf8',timeout:5000});
  assert.equal(invalid.status,1);assert.match(invalid.stderr,/APP_PASSWORD_SHA256/);
  let app=await start(data);
  const unauthorized=await expectStatus('/',{authorized:false},401);assert.match(unauthorized.headers['www-authenticate'],/Basic/);
  await expectStatus('/api/health',{token:'Basic '+Buffer.from('operator:wrong').toString('base64')},401);
  await expectStatus('/api/health',{host:'foreign.example'},403);
  const health=await expectStatus('/api/health',{},200);assert.equal(health.json.deployment,'private');assert.equal(health.json.intake,'structured');assert.equal(health.headers['cache-control'],'no-store');assert.match(health.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.equal((await expectStatus('/api/ready',{},200)).json.storage,'writable');
  await expectStatus('/api/sessions',{method:'POST',originHeader:'https://foreign.example',body:{}},403);
  // CLI/browser write with omitted Origin is rejected; force no origin via direct HTTPS.
  const omitted=await new Promise((resolve,reject)=>{const req=request(origin+'/api/sessions',{method:'POST',ca,headers:{Authorization:auth,'Content-Type':'application/json'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);req.end('{}');});assert.equal(omitted,403);
  await expectStatus('/api/sessions/seed',{method:'POST',body:{seedId:'integration-heavy'}},400);
  await expectStatus('/api/sessions',{method:'POST',body:{customerName:'Synthetic',opportunityName:'demo',providerMode:'MOCK'}},400);
  let s=(await expectStatus('/api/sessions',{method:'POST',body:{customerName:'Synthetic A',opportunityName:'Dispatch reconciliation',providerMode:'PILOT'}},201)).json;
  const post=async(path,body={},status=200)=>{const r=await expectStatus('/api/sessions/'+s.id+'/'+path,{method:'POST',body:{expectedRevision:s.revision,...body}},status);if(status===200)s=r.json;return r;};
  await expectStatus('/api/sessions/'+s.id,{authorized:false},401);
  await post('input',{title:'Sales',text:'FR | HIGH | Staff review disputed dispatch status.\nDATA | HIGH | ERP is authoritative for dispatch status.',inputKind:'PASTED_TEXT',sanitized:true});
  const stale=s.revision-1;
  await expectStatus('/api/sessions/'+s.id+'/input',{method:'POST',body:{expectedRevision:stale,title:'Stale',text:'FR | HIGH | Stale edit.',inputKind:'PASTED_TEXT',sanitized:true}},409);
  await post('input',{title:'Warehouse',text:'SEC | HIGH | Only assigned supervisors approve dispatch exceptions.\nDATA | HIGH | WMS is authoritative for dispatch status.',inputKind:'PASTED_TEXT',sanitized:true,sourceAction:'APPEND'});
  await post('analyze');assert.deepEqual(s.activeSourceIds,['DOC_01','DOC_02']);
  for(const kind of ['requirements','assumptions','questions'])for(const record of Object.values(s[kind]))await post(kind+'/'+record.id+'/review');
  await post('approve',{},400);
  await post('conflicts',{topic:'Dispatch authority',claims:[{documentId:'DOC_01',sectionId:'SRC_02',excerpt:'ERP is authoritative for dispatch status.',relation:'CONTEXT'},{documentId:'DOC_02',sectionId:'SRC_04',excerpt:'WMS is authoritative for dispatch status.',relation:'CONTEXT'}]});
  await post('conflicts/CF_01/resolve',{selectedIndex:1,reviewer:'Synthetic operator',rationale:'Fictional exercise confirms WMS.',requirementType:'DATA'});
  assert.equal(s.requirements.DATA_01.inclusion,'EXCLUDED');
  await post('sources/review',{reviewer:'Synthetic operator',note:'Compared both source documents.',confirmed:true});
  for(const kind of ['requirements','assumptions','questions'])for(const record of Object.values(s[kind]).filter(r=>r.lifecycle==='ACTIVE'&&r.review!=='REVIEWED'))await post(kind+'/'+record.id+'/review');
  await post('approve');
  for(const operation of ['prd-scope','architecture','strategies','delivery']){
    await post('generate',{operation});const run=Object.values(s.generationRuns).at(-1);
    for(const p of run.proposals)await post('runs/'+run.id+'/sections/'+p.target.id+'/review',{decision:'ACCEPTED'});
  }
  await post('estimate/prepare');await post('estimate/review',{confirmed:true});await post('estimate/calculate');
  await post('quality/evaluate');
  let preview=(await expectStatus('/api/sessions/'+s.id+'/package',{},200)).json;
  assert.equal(preview.gate.status,'REVIEW_REQUIRED');
  await post('package/acknowledge',{snapshotHash:preview.snapshotHash,confirmed:true});
  preview=(await expectStatus('/api/sessions/'+s.id+'/package',{},200)).json;
  const exported=await expectStatus('/api/sessions/'+s.id+'/package/export',{method:'POST',body:{expectedRevision:s.revision,snapshotHash:preview.snapshotHash}},200);
  assert.equal(createHash('sha256').update(exported.text).digest('hex'),exported.headers['x-content-sha256']);
  const saved=(await expectStatus('/api/sessions/'+s.id,{},200)).json;
  const duplicate=spawnSync(process.execPath,['dist/server/server/main.js'],{env:envFor(data),encoding:'utf8',timeout:5000});
  assert.equal(duplicate.status,1);assert.match(duplicate.stderr,/locked/);
  const blocked=spawnSync(process.execPath,['scripts/private-backup.mjs','backup',data,join(tmp,'blocked-backup')],{encoding:'utf8',timeout:5000});assert.equal(blocked.status,1);assert.match(blocked.stderr,/locked/);
  await stop(app);assert.ok(!(await readdir(data)).includes('.server.lock'));
  const localRefusal=spawnSync(process.execPath,['dist/server/server/main.js'],{env:{...envFor(data),APP_MODE:'local'},encoding:'utf8',timeout:5000});
  assert.equal(localRefusal.status,1);assert.match(localRefusal.stderr,/Private data cannot be opened/);
  const backup=join(tmp,'backup'), restore=join(tmp,'restore');
  const liveBackup=spawnSync(process.execPath,['scripts/private-backup.mjs','backup',data,backup],{encoding:'utf8',timeout:5000});
  // Service is already stopped: backup CLI acquires the exclusive lock and verifies every case.
  assert.equal(liveBackup.status,0,liveBackup.stderr);
  const restoreResult=spawnSync(process.execPath,['scripts/private-backup.mjs','restore',backup,restore],{encoding:'utf8',timeout:5000});
  assert.equal(restoreResult.status,0,restoreResult.stderr);
  const existing=spawnSync(process.execPath,['scripts/private-backup.mjs','restore',backup,restore],{encoding:'utf8',timeout:5000});assert.equal(existing.status,1);
  await writeFile(join(backup,'BACKUP-SHA256.json'),'{}');
  const tampered=spawnSync(process.execPath,['scripts/private-backup.mjs','restore',backup,join(tmp,'tampered')],{encoding:'utf8',timeout:5000});
  assert.equal(tampered.status,1);assert.match(tampered.stderr,/manifest/);
  app=await start(restore);
  const recovered=(await expectStatus('/api/sessions/'+s.id,{},200)).json;assert.deepEqual(recovered,saved);
  assert.equal(recovered.exportReceipts.at(-1).fileHash,exported.headers['x-content-sha256']);
  await stop(app);
  console.log('PASS: private HTTPS, authentication, host/Origin restrictions, no demo mode, readiness, revision conflict, multi-document adjudication, generated artifacts, estimate, export hash, exclusive storage lock, stopped-service backup/restore and restart.');
}finally{
  for(const child of children){await stop(child).catch(()=>{});}
  await rm(tmp,{recursive:true,force:true});
}
