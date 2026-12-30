import { test,expect } from '@playwright/test';
import { Pool } from 'pg';
import { createHash,randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../../src/server/app.js';
import { EnterpriseRepository } from '../../src/persistence/enterprise-repository.js';

test.use({actionTimeout:15000});
test('enterprise browser login, case discovery, invitations, independent review, revocation and logout',async({browser})=>{
  test.setTimeout(120000);
  const url=process.env.TEST_DATABASE_ADMIN_URL;
  test.skip(!url,'Requires disposable PostgreSQL service');
  if(!url||new URL(url).pathname!=='/deal_test'||!['127.0.0.1','localhost'].includes(new URL(url).hostname))throw Error('Only disposable local deal_test database allowed.');
  const admin=new Pool({connectionString:url});
  const role='deal_browser_'+randomBytes(6).toString('hex'),secret=randomBytes(32).toString('hex'),userUrl=new URL(url);
  userUrl.username=role;userUrl.password=secret;
  const temp=await mkdtemp(join(tmpdir(),'deal-enterprise-browser-'));
  const cert=join(temp,'cert.pem'),key=join(temp,'key.pem');
  let createdRole=false,createdSchema=false;
  let server:ReturnType<typeof createServer>|undefined,runtime:Pool|undefined;
  const contexts:Awaited<ReturnType<typeof browser.newContext>>[]=[];
  try{
    expect((await admin.query("SELECT 1 FROM pg_namespace WHERE nspname='deal'")).rowCount).toBe(0);
    await admin.query(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD '${secret}'`);createdRole=true;
    execFileSync(process.execPath,['scripts/enterprise-admin.mjs','migrate',role],{env:{...process.env,DATABASE_ADMIN_URL:url,DB_LOCAL_PLAINTEXT:'1'},stdio:'pipe'});createdSchema=true;
    const users=['owner','reviewer','outsider'];const passwords=Object.fromEntries(users.map(u=>[u,randomBytes(32).toString('hex')]));
    for(const u of users)await admin.query('INSERT INTO deal.users(username,password_hash) VALUES ($1,$2)',[u,createHash('sha256').update(passwords[u]!).digest('hex')]);
    runtime=new Pool({connectionString:userUrl.href});
    const repo=new EnterpriseRepository(runtime);await repo.ready();
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
    server=createServer({cert:await readFile(cert),key:await readFile(key)});
    await new Promise<void>(resolve=>server!.listen(0,'127.0.0.1',resolve));
    const address=server.address();if(!address||typeof address==='string')throw Error('Missing address');
    const origin='https://127.0.0.1:'+address.port;
    server.on('request',createApp(repo,{kind:'enterprise',origin:new URL(origin),repository:repo,ready:()=>repo.ready()}));
    async function login(username:string){
      // Temporary self-signed certificate only; protocol smoke uses exact certificate trust.
      const context=await browser.newContext({ignoreHTTPSErrors:true});contexts.push(context);
      const page=await context.newPage();await page.goto(origin);
      await page.getByLabel('Account',{exact:true}).fill(username);
      await page.getByLabel('Issued password').fill(passwords[username]!);
      await page.getByRole('button',{name:'Sign in',exact:true}).click();
      await expect(page.getByText('Signed in as '+username)).toBeVisible();
      return page;
    }
    const owner=await login('owner');
    await owner.getByLabel('Customer name').fill('Fictional Co');
    await owner.getByLabel('Opportunity name').fill('Dispatch browser test');
    await owner.getByRole('button',{name:'Create session',exact:true}).click();
    await expect(owner.getByText('Your role:')).toContainText('owner');
    await owner.getByLabel('Existing account').fill('reviewer');
    await owner.getByRole('combobox',{name:'Case role',exact:true}).selectOption('reviewer');
    await owner.getByRole('button',{name:'Set case access'}).click();
    await expect(owner.getByRole('button',{name:'Revoke reviewer'})).toBeVisible();
    await owner.getByLabel('Input title').fill('Sales');
    await owner.getByLabel('Customer requirements').fill('FR | HIGH | Staff review disputed dispatch.');
    await owner.getByLabel('I verified the text contains').check();
    await owner.getByRole('button',{name:'Save customer input'}).click();
    await expect(owner.getByLabel('Active source document')).toHaveValue('DOC_01');
    await owner.getByRole('button',{name:'Analyze pilot input'}).click();
    await expect(owner.getByRole('button',{name:'Inspect FR_01',exact:true})).toBeVisible();
    const reviewer=await login('reviewer');
    await reviewer.getByRole('button',{name:'Dispatch browser test · Fictional Co'}).click();
    await expect(reviewer.getByText('Your role:')).toContainText('reviewer');
    await reviewer.getByRole('button',{name:'Inspect FR_01',exact:true}).click();
    await reviewer.getByRole('button',{name:'Review FR_01',exact:true}).click();
    await expect(reviewer.getByTestId('requirement-detail')).toContainText('REVIEWED');
    await expect(reviewer.getByTestId('scope-status')).toContainText('READY_FOR_REVIEW');
    await reviewer.getByRole('button',{name:'Approve reviewed scope'}).click();
    await expect(reviewer.getByTestId('scope-status')).toContainText('APPROVED');
    // Real browser session state, independent audit actor.
    await reviewer.screenshot({path:'test-results/enterprise-reviewer.png',fullPage:true});
    const outsider=await login('outsider');await expect(outsider.getByText('No assigned cases yet.')).toBeVisible();
    const id=await reviewer.getByLabel('Session ID').inputValue();
    await outsider.getByLabel('Session ID').fill(id);await outsider.getByRole('button',{name:'Load session',exact:true}).click();
    await expect(outsider.getByRole('alert')).toContainText('Session not found');
    await owner.getByRole('button',{name:'Revoke reviewer'}).click();
    await expect(owner.getByRole('button',{name:'Revoke reviewer'})).toHaveCount(0);
    await reviewer.getByRole('button',{name:'Refresh cases'}).click();
    await expect(reviewer.getByText('No assigned cases yet.')).toBeVisible();
    await reviewer.getByRole('button',{name:'Sign out'}).click();
    await expect(reviewer.getByRole('button',{name:'Sign in',exact:true})).toBeVisible();
    await expect(reviewer.getByText('Dispatch browser test · Fictional Co')).toHaveCount(0);
    const audit=await admin.query("SELECT actor,action FROM deal.audit WHERE case_id=$1 AND action='approve'",[id]);
    expect(audit.rows).toEqual([{actor:'reviewer',action:'approve'}]);
  }finally{
    for(const context of contexts)await context.close().catch(()=>undefined);
    if(server){server.closeAllConnections();await new Promise<void>(resolve=>server!.close(()=>resolve()));}
    await runtime?.end();
    if(createdSchema)await admin.query('DROP SCHEMA deal CASCADE');
    if(createdRole)await admin.query('DROP ROLE "'+role+'"');
    await admin.end();await rm(temp,{recursive:true,force:true});
  }
});
