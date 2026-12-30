import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ScopingSessionSchema, SessionIdSchema, type ScopingSession } from '../domain/index.js';
import { ApplicationError, ConflictError, NotFoundError, PersistenceError, ValidationError } from '../application/errors.js';
import { validateScopeIntegrity, validateImmutableSources } from '../validation/scope-integrity.js';
import { retainControlledChange } from '../impact/history.js';
import type { SessionRepository } from './repository.js';

export type Role = 'owner'|'editor'|'reviewer'|'viewer';
export type Permission = 'read'|'edit'|'review'|'manage'|'export'|'create';
export interface Actor {username:string; tokenHash:string; permission:Permission; action:string;target?:string}
export const actorContext = new AsyncLocalStorage<Actor>();
const hash = (secret:string) => createHash('sha256').update(secret).digest('hex');
const forbidden = () => new ApplicationError('FORBIDDEN','Your case role does not allow this action.',403);
const unauthorized = () => new ApplicationError('UNAUTHORIZED','Sign in again.',401);
function actor() { const a=actorContext.getStore(); if(!a) throw unauthorized(); return a; }
function idCheck(id:string) { if(!SessionIdSchema.safeParse(id).success) throw new NotFoundError(); }
function validated(raw:unknown) {
  const p=ScopingSessionSchema.safeParse(raw);
  if(!p.success) throw new ValidationError('Session failed schema validation.',p.error.issues.map(i=>i.path.join('.')));
  validateScopeIntegrity(p.data); return p.data;
}
function validateChange(previous:ScopingSession,next:ScopingSession) {
  validateImmutableSources(previous,next);
  if(previous.exportReceipts?.some((r,i)=>JSON.stringify(r)!==JSON.stringify(next.exportReceipts?.[i]))) throw new ValidationError('Export receipts are immutable.');
  retainControlledChange(previous,next);
}
function allowed(role:Role,permission:Permission) {
  if(permission==='read') return true;
  if(permission==='manage') return role==='owner';
  if(permission==='review'||permission==='export') return role==='reviewer';
  if(permission==='edit') return role==='owner'||role==='editor';
  return false;
}

export class EnterpriseRepository implements SessionRepository {
  constructor(private readonly pool:Pool) {}
  private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T> {
    const c=await this.pool.connect();let broken=false;
    try { await c.query('BEGIN'); const result=await work(c); await c.query('COMMIT'); return result; }
    catch(e) { await c.query('ROLLBACK').catch(()=>{broken=true;}); if(e instanceof ApplicationError) throw e; throw new PersistenceError('Database operation could not be confirmed. Reload the case before retrying.'); }
    finally { c.release(broken); }
  }
  async exclusiveAnalysis<T>(id:string,work:()=>Promise<T>):Promise<T> {
    await this.load(id); // establish case edit authority before occupying the inference slot
    const c=await this.pool.connect();
    let acquired=false;let broken=false;
    try {
      acquired=(await c.query('SELECT pg_try_advisory_lock(417, 901) AS acquired')).rows[0].acquired;
      if(!acquired)throw new ApplicationError('BUSY','Another analysis is running. Wait and retry.',429);
      return await work();
    }finally{
      if(acquired)try{await c.query('SELECT pg_advisory_unlock(417, 901)');}catch{broken=true;}
      c.release(broken);
    }
  }
  async ready() {
    const r=await this.pool.query("SELECT version, current_user AS runtime, (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser, has_table_privilege(current_user,'deal.audit','UPDATE') OR has_table_privilege(current_user,'deal.audit','DELETE') OR has_table_privilege(current_user,'deal.audit','TRUNCATE') AS can_modify_audit, has_table_privilege(current_user,'deal.users','UPDATE') OR has_table_privilege(current_user,'deal.users','DELETE') OR has_schema_privilege(current_user,'deal','CREATE') AS unsafe_runtime FROM deal.schema_version");
    if(r.rowCount!==1||r.rows[0].version!==1||r.rows[0].superuser||r.rows[0].can_modify_audit||r.rows[0].unsafe_runtime) throw Error('Runtime role or schema is unsafe.');
  }
  async authenticate(token:string):Promise<{username:string;tokenHash:string}|null> {
    if(!/^[a-f0-9]{64}$/.test(token)) return null;
    const tokenHash=hash(token);
    const r=await this.pool.query('SELECT u.username FROM deal.login_sessions s JOIN deal.users u USING(username) WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active',[tokenHash]);
    return r.rowCount===1 ? {username:r.rows[0].username,tokenHash}:null;
  }
  private async checkActor(c:PoolClient,a:Actor) {
    await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 417))',[a.username]);
    const r=await c.query('SELECT u.username FROM deal.login_sessions s JOIN deal.users u USING(username) WHERE s.token_hash=$1 AND s.username=$2 AND s.expires_at>now() AND u.active',[a.tokenHash,a.username]);
    if(!r.rowCount) throw unauthorized();
  }
  private async audit(c:PoolClient,a:Actor,id:string|null,session?:ScopingSession,member?:string,role?:Role) {
    await c.query('INSERT INTO deal.audit(actor, case_id, action, permission, revision, operational_revision, member, member_role, target) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',[a.username,id,a.action,a.permission,session?.revision??null,session?.operationalRevision??null,member??null,role??null,a.target??null]);
  }
  async login(username:string,password:string):Promise<string> {
    if(!/^[a-zA-Z0-9._-]{1,64}$/.test(username)||! /^[a-f0-9]{64}$/.test(password)) throw unauthorized();
    return this.tx(async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 417))',[username]);
      const r=await c.query('SELECT password_hash,active FROM deal.users WHERE username=$1',[username]);
      const stored=r.rows[0]?.password_hash??'0'.repeat(64);
      const equal=timingSafeEqual(Buffer.from(hash(password),'hex'),Buffer.from(stored,'hex'));
      if(!r.rows[0]?.active||!equal) throw unauthorized();
      const token=randomBytes(32).toString('hex'),tokenHash=hash(token);
      // Avoid unbounded expired sessions; revoke only on logout or administration.
      await c.query('DELETE FROM deal.login_sessions WHERE username=$1 AND expires_at<=now()',[username]);
      await c.query('DELETE FROM deal.login_sessions WHERE token_hash IN (SELECT token_hash FROM deal.login_sessions WHERE username=$1 ORDER BY expires_at DESC,token_hash OFFSET 4)',[username]);
      await c.query("INSERT INTO deal.login_sessions(token_hash,username,expires_at) VALUES ($1,$2,now()+interval '8 hours')",[tokenHash,username]);
      await this.audit(c,{username,tokenHash,permission:'read',action:'login'},null);
      return token;
    });
  }
  async logout() {
    const a=actor();
    await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 417))',[a.username]);await c.query('DELETE FROM deal.login_sessions WHERE token_hash=$1 AND username=$2',[a.tokenHash,a.username]);await this.audit(c,{...a,action:'logout'},null);});
  }
  private async access(c:PoolClient,id:string, permission:Permission,write=false) {
    idCheck(id); const a=actor(); await this.checkActor(c,a);
    // Lock case before membership; all mutations, including ACL changes, share this ordering.
    const r=await c.query('SELECT c.body,c.revision,c.operational_revision,m.role FROM deal.cases c JOIN deal.members m ON c.id=m.case_id WHERE c.id=$1 AND m.username=$2 '+(write?'FOR UPDATE OF c':'FOR SHARE OF c'),[id,a.username]);
    if(!r.rowCount) throw new NotFoundError();
    // READ COMMITTED row-lock wait may have used an older membership snapshot; re-read after locking.
    const membership=await c.query('SELECT role FROM deal.members WHERE case_id=$1 AND username=$2',[id,a.username]);
    if(!membership.rowCount) throw new NotFoundError();
    const role=membership.rows[0].role as Role;
    if(!allowed(role,permission)) throw forbidden();
    if(write&&(permission==='review'||permission==='export'||permission==='edit')) {
      const opposite=permission==='edit'?['review','export']:['edit','create'];
      const conflict=await c.query('SELECT 1 FROM deal.audit WHERE case_id=$1 AND actor=$2 AND permission=ANY($3::text[]) LIMIT 1',[id,a.username,opposite]);
      if(conflict.rowCount) throw new ApplicationError('FORBIDDEN','A contributor cannot switch between editing and independent review on the same case.',403);
    }
    const body=validated(r.rows[0].body);
    if(body.id!==id||body.revision!==r.rows[0].revision||body.operationalRevision!==r.rows[0].operational_revision) throw new PersistenceError('Invalid stored case.');
    return {body,role};
  }
  async create(session:ScopingSession) {
    const a=actor(); if(a.permission!=='create'||session.providerMode!=='PILOT') throw forbidden();
    const body=validated(session);
    await this.tx(async c=>{await this.checkActor(c,a);
      await c.query('INSERT INTO deal.cases(id,revision,operational_revision,body) VALUES ($1,$2,$3,$4)',[body.id,body.revision,body.operationalRevision,body]);
      await c.query("INSERT INTO deal.members(case_id,username,role) VALUES ($1,$2,'owner')",[body.id,a.username]);await this.audit(c,a,body.id,body);
    });
  }
  async load(id:string) {return this.tx(async c=>(await this.access(c,id,actor().permission==='create'?'read':actor().permission)).body);}
  async save(session:ScopingSession,expectedRevision:number) {
    const a=actor(); if(!['edit','review','export'].includes(a.permission)) throw forbidden();
    const next=validated(session);
    await this.tx(async c=>{
      const {body:previous}=await this.access(c,next.id,a.permission,true);
      if(previous.revision!==expectedRevision||next.revision!==expectedRevision+1||next.operationalRevision!==previous.operationalRevision) throw new ConflictError();
      validateChange(previous,next);
      await c.query('UPDATE deal.cases SET revision=$2,operational_revision=$3,body=$4 WHERE id=$1',[next.id,next.revision,next.operationalRevision,next]);
      await this.audit(c,a,next.id,next);
    });
  }
  async operational(id:string,expectedRevision:number,update:(session:ScopingSession)=>void) {
    const a=actor(); if(!['edit','review','export'].includes(a.permission)) throw forbidden();
    return this.tx(async c=>{
      const {body:previous}=await this.access(c,id,a.permission,true);
      if(previous.revision!==expectedRevision) throw new ConflictError();
      const next=structuredClone(previous);update(next);next.operationalRevision++;
      if(next.revision!==previous.revision) throw new ConflictError();
      const body=validated(next);validateChange(previous,body);
      await c.query('UPDATE deal.cases SET operational_revision=$2,body=$3 WHERE id=$1',[id,body.operationalRevision,body]);await this.audit(c,a,id,body);return body;
    });
  }
  async delete(id:string,expectedRevision:number) {
    const a=actor();if(a.permission!=='manage')throw forbidden();
    await this.tx(async c=>{const {body}=await this.access(c,id,'manage',true);if(body.revision!==expectedRevision)throw new ConflictError();await this.audit(c,a,id,body);await c.query('DELETE FROM deal.cases WHERE id=$1',[id]);});
  }
  async list() {
    const a=actor();
    return this.tx(async c=>{await this.checkActor(c,a);return (await c.query("SELECT c.id,m.role,c.revision,c.body->'context'->>'customerName' AS customer,c.body->'context'->>'opportunityName' AS opportunity FROM deal.members m JOIN deal.cases c ON c.id=m.case_id WHERE m.username=$1 ORDER BY c.id",[a.username])).rows;});
  }
  async members(id:string) {
    return this.tx(async c=>{const {role}=await this.access(c,id,'read');return {role,members:role==='owner'?(await c.query('SELECT username,role FROM deal.members WHERE case_id=$1 ORDER BY username',[id])).rows:[]};});
  }
  async changeMember(id:string,username:string,role:Exclude<Role,'owner'>|null) {
    const a=actor();if(a.permission!=='manage'||username===a.username)throw forbidden();
    if(!/^[a-zA-Z0-9._-]{1,64}$/.test(username))throw new ValidationError('Invalid account name.');
    await this.tx(async c=>{
      const {body}=await this.access(c,id,'manage',true);
      const user=await c.query('SELECT active FROM deal.users WHERE username=$1',[username]);
      if(!user.rows[0]||(role!==null&&!user.rows[0].active))throw new ValidationError('Account unavailable.');
      if(role===null) await c.query("DELETE FROM deal.members WHERE case_id=$1 AND username=$2 AND role<>'owner'",[id,username]);
      else await c.query("INSERT INTO deal.members(case_id,username,role) VALUES ($1,$2,$3) ON CONFLICT(case_id,username) DO UPDATE SET role=EXCLUDED.role WHERE deal.members.role<>'owner'",[id,username,role]);
      await this.audit(c,a,id,body,username,role??undefined);
    });
  }
  async auditTrail(id:string) {
    return this.tx(async c=>{await this.access(c,id,'manage');return (await c.query('SELECT id,at,actor,action,permission,revision,operational_revision,member,member_role,target FROM deal.audit WHERE case_id=$1 ORDER BY id DESC LIMIT 200',[id])).rows;});
  }
}
