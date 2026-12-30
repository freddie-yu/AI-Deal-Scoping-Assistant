import type { Express, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { actorContext, type EnterpriseRepository, type Permission } from '../persistence/enterprise-repository.js';
import { ApplicationError, ValidationError } from '../application/errors.js';

const COOKIE='__Host-deal_session';
const cookieOptions={httpOnly:true,secure:true,sameSite:'strict' as const,path:'/'};
function token(req:Request) {
  const values=(req.get('cookie')??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+'='));
  return values.length===1?values[0]!.slice(COOKIE.length+1):'';
}
const invalid=()=>new ApplicationError('UNAUTHORIZED','Sign in with your issued account credential.',401);
const ID='[^/]+';
const match=(suffix:string)=>new RegExp('^/api/sessions/'+ID+'/'+'(?:'+suffix+')$');
const reviewRoutes=[
  match('conflicts/'+ID+'/(resolve|dismiss)'),match('sources/review'),match('(requirements|assumptions|questions)/'+ID+'/review'),
  match('approve'),match('runs/'+ID+'/sections/'+ID+'/review'),match('estimate/review'),match('package/acknowledge'),
];
const editRoutes=[
  match('input|analyze|conflicts|generate|impact/(recalculate|regenerate)|quality/evaluate|estimate/(prepare|reconcile|calculate|boundaries)'),
  match('requirements/'+ID+'/expected-users'),match('questions/'+ID+'/answer')
];
// Match only explicit routes. Unknown methods and write paths fail closed. No client-provided actor or role.
export function operation(method:string,path:string):{permission:Permission;action:string;target?:string}|null {
  if(method==='GET'||method==='HEAD') return {permission:match('audit').test(path)?'manage':'read',action:'read'};
  if(method==='POST'&&path==='/api/sessions') return {permission:'create',action:'case.create'};
  if(method==='DELETE'&&new RegExp('^/api/sessions/'+ID+'$').test(path))return {permission:'manage',action:'case.delete'};
  if(method==='POST'&&match('members').test(path))return {permission:'manage',action:'member.set'};
  if(method==='DELETE'&&match('members/'+ID).test(path))return {permission:'manage',action:'member.revoke'};
  if(method==='POST'&&match('package/export').test(path))return {permission:'export',action:'package.export'};
  if((method==='POST'&&reviewRoutes.some(r=>r.test(path)))||(method==='POST'&&match('estimate/review').test(path)))return {permission:'review',action:canonicalAction(path),target:canonicalTarget(path)};
  if((method==='POST'&&editRoutes.some(r=>r.test(path)))||(method==='PATCH'&&[match('(requirements|assumptions)/'+ID),match('estimate/configuration'),match('estimate/units/'+ID)].some(r=>r.test(path))))return {permission:'edit',action:canonicalAction(path),target:canonicalTarget(path)};
  if(method==='POST'&&path==='/api/auth/logout')return {permission:'read',action:'logout'};
  return null;
}
function canonicalAction(path:string) {
  const parts=path.split('/').slice(4),first=parts[0]!;
  if(['requirements','assumptions','questions','conflicts'].includes(first))return [first,parts[2]??'edit'].join('.');
  if(first==='runs')return 'artifact.review';
  return parts.join('.').replace(/^estimate\.units\..*$/,'estimate.units.edit');
}
function canonicalTarget(path:string) {
  const parts=path.split('/').slice(4);
  const selected=parts[0]==='runs'?[parts[1],parts[3]]:parts[0]==='estimate'&&parts[1]==='units'?[parts[2]]:['requirements','assumptions','questions','conflicts'].includes(parts[0]??'')?[parts[1]]:[];
  // Persist only bounded canonical domain IDs. No raw route data, source or prose.
  const target=selected.filter(x=>x&&/^[A-Z]{1,8}_[0-9]{2,10}$/.test(x)).join('/');
  return target||undefined;
}
export function enterpriseRoutes(app:Express,repo:EnterpriseRepository) {
  app.post('/api/auth/login',async(req,res)=>{
    const body=z.object({username:z.string().max(64),password:z.string().max(64)}).strict().safeParse(req.body);
    if(!body.success)throw invalid();
    const raw=await repo.login(body.data.username,body.data.password);
    res.cookie(COOKIE,raw,{...cookieOptions,maxAge:8*3600*1000});res.json({username:body.data.username});
  });
  app.use('/api',async(req:Request,res:Response,next:NextFunction)=>{
    // Mounted /api middleware sees a stripped URL; original path excludes query.
    const path='/api'+req.path;
    const auth=await repo.authenticate(token(req));
    if(!auth)throw invalid();
    const op=operation(req.method,path);
    if(!op)throw new ApplicationError('FORBIDDEN','Action unavailable in enterprise mode.',403);
    // User aliases in conflict/cross-source review are replaced by authenticated identity.
    if(req.method==='POST'&&[match('conflicts/'+ID+'/(resolve|dismiss)'),match('sources/review')].some(r=>r.test(path))&&req.body&&typeof req.body==='object'&&!Array.isArray(req.body))
      req.body.reviewer=auth.username;
    actorContext.run({...auth,...op},next);
  });
  app.get('/api/auth/me',(_req,res)=>res.json({username:actorContext.getStore()!.username}));
  app.post('/api/auth/logout',async(_req,res)=>{await repo.logout();res.clearCookie(COOKIE,cookieOptions);res.json({ok:true});});
  app.get('/api/sessions',async(_req,res)=>res.json(await repo.list()));
  app.get('/api/sessions/:id/members',async(req,res)=>res.json(await repo.members(req.params.id)));
  app.post('/api/sessions/:id/members',async(req,res)=>{
    const parsed=z.object({username:z.string().max(64),role:z.enum(['editor','reviewer','viewer'])}).strict().safeParse(req.body);
    if(!parsed.success)throw new ValidationError('Choose an account and a valid case role.');
    await repo.changeMember(req.params.id,parsed.data.username,parsed.data.role);res.json(await repo.members(req.params.id));
  });
  app.delete('/api/sessions/:id/members/:username',async(req,res)=>{await repo.changeMember(req.params.id,req.params.username,null);res.json(await repo.members(req.params.id));});
  app.get('/api/sessions/:id/audit',async(req,res)=>res.json(await repo.auditTrail(req.params.id)));
}
