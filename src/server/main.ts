import { createServer } from 'node:https';
import { readFile } from 'node:fs/promises';
import { createApp } from './app.js';
import { JsonSessionRepository } from '../persistence/json-repository.js';
import { deploymentConfig } from './deployment.js';
import { enterprisePool } from '../persistence/postgres-config.js';
import { EnterpriseRepository } from '../persistence/enterprise-repository.js';
import { acquireStorage, probeStorage } from './storage.js';

async function start() {
  const config = deploymentConfig(process.env);
  if (config.kind === 'local') {
    const release = await acquireStorage(config.dataDir, 'local');
    try {
      const server = createApp(new JsonSessionRepository(config.dataDir)).listen(config.port, config.host);
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.once('listening', resolve); });
      console.info('AI Deal Scoping Assistant: http://127.0.0.1:3001 (local)');
      let stopping = false;
      const stop = () => {
        if (stopping) return; stopping = true;
        server.close(() => { void release().catch(() => { process.exitCode = 1; }); });
      };
      process.on('SIGTERM', stop); process.on('SIGINT', stop);
    } catch (error) { await release(); throw error; }
    return;
  }
  process.umask(0o077);
  const cert = await readFile(config.certFile), key = await readFile(config.keyFile);
  if(config.kind==='enterprise') {
    const pool=enterprisePool();
    pool.on('error',()=>console.error('PostgreSQL idle connection failed.'));
    try {
      const repository=new EnterpriseRepository(pool);
      await repository.ready();
      const app=createApp(repository,{kind:'enterprise',origin:config.origin,repository,ready:()=>repository.ready()});
      const server=createServer({cert,key,minVersion:'TLSv1.2',maxHeaderSize:8192},app);
      server.headersTimeout=10000;server.requestTimeout=20000;server.keepAliveTimeout=5000;server.maxRequestsPerSocket=100;
      await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(config.port,config.host,resolve);});
      console.info(`AI Deal Scoping Assistant: ${config.origin.origin} (enterprise)`);
      let stopping=false;
      const stop=()=>{if(stopping)return;stopping=true;server.close(()=>{void pool.end().catch(()=>{process.exitCode=1;});});};
      process.on('SIGTERM',stop);process.on('SIGINT',stop);
    }catch(e){await pool.end();throw e;}
    return;
  }
  const release = await acquireStorage(config.dataDir, 'private');
  try {
    const app = createApp(new JsonSessionRepository(config.dataDir), {
      kind: 'private', origin: config.origin, operator: config.operator, passwordHash: config.passwordHash,
      ready: () => probeStorage(config.dataDir)
    });
    const server = createServer({ cert, key, minVersion: 'TLSv1.2', maxHeaderSize: 8192 }, app);
    server.headersTimeout = 10000;
    server.requestTimeout = 20000;
    server.keepAliveTimeout = 5000;
    server.maxRequestsPerSocket = 100;
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(config.port, config.host, resolve); });
    console.info(`AI Deal Scoping Assistant: ${config.origin.origin} (private, one operator)`);
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      server.close(async error => {
        try { await release(); if (error) process.exitCode = 1; }
        catch { process.exitCode = 1; console.error('Storage lock release failed. Check the service before restarting.'); }
      });
    };
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
  } catch (error) { await release(); throw error; }
}
start().catch(error => {
  // Never log credential values, certificate material, source or session contents.
  if(process.env.APP_MODE==='enterprise')console.error('Enterprise startup failed. Check deployment settings, TLS files and database role.');
  else console.error('Startup failed:',error instanceof Error?error.message:'Unknown startup error.');
  process.exitCode = 1;
});
