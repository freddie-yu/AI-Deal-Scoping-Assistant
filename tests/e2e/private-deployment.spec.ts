import { test, expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

test('authenticated private HTTPS browser supports adjudication and renders AWS architecture', async ({ browser }) => {
 test.setTimeout(180000);
 const directory=await mkdtemp(join(tmpdir(),'private-browser-'));
 const key=join(directory,'key.pem'),cert=join(directory,'cert.pem');
 const password=randomBytes(32).toString('hex');
 const reserve=createServer();await new Promise<void>(resolve=>reserve.listen(0,'127.0.0.1',resolve));const address=reserve.address();if(!address||typeof address==='string')throw Error('Port allocation failed');const port=address.port;
 await new Promise<void>(resolve=>reserve.close(()=>resolve()));
 const origin='https://127.0.0.1:'+port;
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
 const child=spawn(process.execPath,['dist/server/server/main.js'],{env:{...process.env,NODE_ENV:'production',APP_MODE:'private',APP_ORIGIN:origin,APP_BIND:'127.0.0.1',APP_OPERATOR:'operator',APP_PASSWORD_SHA256:createHash('sha256').update(password).digest('hex'),DATA_DIR:join(directory,'data'),TLS_CERT_FILE:cert,TLS_KEY_FILE:key,PILOT_LOCAL_MODEL:''},stdio:['ignore','ignore','pipe']});
 child.stderr.resume();
 // Only this ephemeral synthetic certificate is not in the browser trust store.
 // scripts/check-private.mjs separately verifies real certificate validation.
 const context=await browser.newContext({ignoreHTTPSErrors:true,httpCredentials:{username:'operator',password},viewport:{width:1280,height:900}});
 try {
 const page=await context.newPage();
 for(let i=0;i<80;i++){try{const response=await context.request.get(origin+'/api/health');if(response.ok())break;}catch{}await delay(100);}
 await page.goto(origin);
 await expect(page.getByRole('status')).toContainText('Server online');
 await expect(page.getByRole('button',{name:'Start seed session'})).toHaveCount(0);
 await page.getByLabel('Customer name').fill('Fictional company');
 await page.getByLabel('Opportunity name').fill('Reconcile dispatch');
 await page.getByRole('button',{name:'Create session',exact:true}).click();
 await page.getByLabel('Input title').fill('Sales');
 await page.getByLabel('Customer requirements').fill('FR | HIGH | Review disputed dispatch.\nDATA | HIGH | ERP owns dispatch status.');
 await page.getByLabel('I verified the text contains').check();
 await page.getByRole('button',{name:'Save customer input'}).click();
 await expect(page.getByLabel('Active source document')).toHaveValue('DOC_01');
 await page.getByRole('button',{name:'Add separate source document'}).click();
 await page.getByLabel('Input title').fill('Warehouse');
 await page.getByLabel('Customer requirements').fill('SEC | HIGH | Assigned supervisors approve.\nDATA | HIGH | WMS owns dispatch status.');
 await page.getByLabel('I verified the text contains').check();
 await page.getByRole('button',{name:'Save separate source'}).click();
 await expect(page.getByLabel('Active source document')).toHaveValue('DOC_02');
 await page.getByRole('button',{name:'Analyze pilot input'}).click();
 await expect(page.getByTestId('source-reconciliation')).toContainText('Review required');
 await page.getByLabel('Conflict topic').fill('Dispatch authority');
 await page.getByLabel('First source claim').selectOption('SRC_02');
 await page.getByLabel('Second source claim').selectOption('SRC_04');
 await page.getByRole('button',{name:'Record source conflict'}).click();
 await expect(page.getByText('CF_01 · Dispatch authority · OPEN')).toBeVisible();
 await expect(page.getByRole('button',{name:'Approve reviewed scope'})).toBeDisabled();
 await page.getByRole('radio',{name:'Warehouse · DOC_02/SRC_04'}).check();
 await page.getByLabel('Adjudicator alias').fill('Reviewer A');
 await page.getByLabel('Decision rationale').fill('Synthetic decision: WMS owns dispatch.');
 await page.getByTestId('source-reconciliation').locator('fieldset').screenshot({path:'test-results/private-conflict.png'});
 await page.getByRole('button',{name:'Resolve CF_01 and draft selected scope'}).click();
 await expect(page.getByText('CF_01 · Dispatch authority · RESOLVED')).toBeVisible();
 // Existing exact selected requirement is reset for review; losing claim remains excluded.
 await page.getByLabel('Review alias').fill('Reviewer A');
 await page.getByLabel('Cross-source review note').fill('Both sources compared; selected claim reviewed.');
 await page.getByLabel('I compared all current documents').check();
 await page.getByRole('button',{name:'Confirm source reconciliation'}).click();
 await expect(page.getByTestId('source-reconciliation')).toContainText('Cross-source review recorded');
 for(const id of ['FR_01','DATA_01','SEC_01','DATA_02']){
  await page.getByRole('button',{name:'Inspect '+id,exact:true}).click();
  await page.getByRole('button',{name:'Review '+id,exact:true}).click();
  await expect(page.getByTestId('requirement-detail')).toContainText('REVIEWED');
 }
 await expect(page.getByTestId('scope-status')).toContainText('READY_FOR_REVIEW');
 await page.getByRole('button',{name:'Approve reviewed scope'}).click();
 await expect(page.getByTestId('scope-status')).toContainText('APPROVED');
 await page.reload();
 await expect(page.getByTestId('source-reconciliation')).toContainText('Synthetic decision: WMS owns dispatch.');
 await expect(page.getByTestId('scope-status')).toContainText('APPROVED');

 const id=await page.evaluate(()=>localStorage.getItem('scoping-session-id'));
 expect(id).toBeTruthy();
 const headers={Authorization:'Basic '+Buffer.from('operator:'+password).toString('base64'),Origin:origin};
 const base=origin+'/api/sessions/'+id;
 let session=await (await context.request.get(base,{headers})).json();
 const post=async(path:string,body:object)=>{const response=await context.request.post(base+'/'+path,{headers,data:{expectedRevision:session.revision,...body}});expect(response.ok(),await response.text()).toBe(true);session=await response.json();};
 for(const operation of ['prd-scope','architecture']){
  await post('generate',{operation});const run=Object.values(session.generationRuns).at(-1) as {id:string;proposals:{target:{id:string}}[]};
  for(const p of run.proposals)await post('runs/'+run.id+'/sections/'+p.target.id+'/review',{decision:'ACCEPTED'});
 }
 await page.reload();
 await expect(page.getByTestId('scope-status')).toContainText('APPROVED');
 await page.getByRole('button',{name:'Architecture',exact:true}).click();
 const diagram=page.getByTestId('architecture-diagram');
 await expect(diagram.locator('svg')).toBeVisible();
 await diagram.screenshot({path:'test-results/private-architecture.png'});
 await expect(page.getByRole('alert')).toHaveCount(0);
 } finally {
  await context.close();
  if(child.exitCode===null&&child.signalCode===null){await new Promise<void>(resolve=>{child.once('exit',()=>resolve());child.kill('SIGTERM');});}
  await rm(directory,{recursive:true,force:true});
 }
});
