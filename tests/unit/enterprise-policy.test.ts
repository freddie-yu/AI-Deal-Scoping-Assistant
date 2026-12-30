import { describe,it,expect } from 'vitest';
import { operation } from '../../src/server/enterprise.js';
import { deploymentConfig } from '../../src/server/deployment.js';
const b='/api/sessions/123e4567-e89b-12d3-a456-426614174000';
describe('enterprise route permissions',()=>{
 it.each([
  ['POST','input','edit'],['POST','analyze','edit'],['POST','conflicts','edit'],
  ['POST','conflicts/CF_01/resolve','review'],['POST','sources/review','review'],
  ['POST','requirements/FR_01/review','review'],['PATCH','requirements/FR_01','edit'],
  ['POST','approve','review'],['POST','generate','edit'],['POST','runs/RUN_01/sections/AS_01/review','review'],
  ['POST','estimate/prepare','edit'],['POST','estimate/review','review'],['POST','estimate/calculate','edit'],
  ['POST','quality/evaluate','edit'],['POST','package/acknowledge','review'],['POST','package/export','export'],
  ['GET','audit','manage'],['POST','members','manage'],['DELETE','members/user','manage']
 ])('maps %s %s to %s',(method,path,permission)=>expect(operation(method,b+'/'+path)?.permission).toBe(permission));
 it.each(['input/extra','analyze/approve','fake/analyze','members/review','conflicts/CF_01/resolve/extra','seed','unknown'])('rejects unregistered writes: %s',path=>expect(operation('POST',b+'/'+path)).toBeNull());
 it('requires HTTPS and explicit deployment mode, not private credentials or filesystem storage',()=>{
  const env={NODE_ENV:'production',APP_MODE:'enterprise',APP_ORIGIN:'https://127.0.0.1:8443',TLS_CERT_FILE:'/tmp/cert',TLS_KEY_FILE:'/tmp/key'};
  expect(deploymentConfig(env).kind).toBe('enterprise');
  expect(()=>deploymentConfig({...env,APP_ORIGIN:'http://127.0.0.1:8443'})).toThrow();
  expect(()=>deploymentConfig({...env,APP_MODE:undefined})).toThrow();
 });
});
