import { randomBytes,createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { enterprisePool } from '../dist/server/persistence/postgres-config.js';
const [command,arg,target]=process.argv.slice(2);
if(!['migrate','issue','rotate','disable','enable','transfer'].includes(command)||!arg||!/^[A-Za-z0-9._-]{1,64}$/.test(arg)||(command==='transfer'&&(!/^[a-f0-9-]{36}$/.test(arg)||!target||!/^[A-Za-z0-9._-]{1,64}$/.test(target)))) {
  console.error('Usage: enterprise-admin.mjs migrate RUNTIME_ROLE | issue/rotate/disable/enable USERNAME | transfer CASE_UUID NEW_OWNER');process.exit(2);
}
const pool=enterprisePool(process.env,'DATABASE_ADMIN_URL');
try {
 if(command==='migrate'){
   if(!/^[a-z_][a-z0-9_]{0,62}$/.test(arg))throw Error('Runtime role must be a lower-case PostgreSQL identifier.');
   const c=await pool.connect();
   try {
     const role=await c.query('SELECT rolsuper,rolcreaterole,rolcreatedb,rolbypassrls,rolcanlogin,rolinherit, current_user=$1 AS self FROM pg_roles WHERE rolname=$1',[arg]);
     const r=role.rows[0];
     if(!r||!r.rolcanlogin||r.rolsuper||r.rolcreaterole||r.rolcreatedb||r.rolbypassrls||r.self)throw Error('Runtime role must already exist as a separate unprivileged login.');
     const inherited=await c.query('SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=$1',[arg]);
     if(inherited.rowCount)throw Error('Runtime login must not inherit or assume database admin roles.');
     await c.query(await readFile(new URL('../deploy/postgres/schema.sql',import.meta.url),'utf8'));
     await c.query('BEGIN');
     const q='"'+arg+'"';
     await c.query(`REVOKE ALL ON SCHEMA deal FROM ${q}; REVOKE ALL ON ALL TABLES IN SCHEMA deal FROM ${q}; REVOKE ALL ON ALL SEQUENCES IN SCHEMA deal FROM ${q}; GRANT USAGE ON SCHEMA deal TO ${q}; GRANT SELECT ON deal.schema_version,deal.users TO ${q}; GRANT SELECT,INSERT,DELETE ON deal.login_sessions TO ${q}; GRANT SELECT,INSERT,UPDATE,DELETE ON deal.cases,deal.members TO ${q}; GRANT SELECT,INSERT ON deal.audit TO ${q}; GRANT USAGE,SELECT ON SEQUENCE deal.audit_id_seq TO ${q};`);
     await c.query('COMMIT');
     console.log('Schema v1 and restricted runtime grants installed.');
   } catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;} finally{c.release();}
 } else if(command==='transfer'){
   const c=await pool.connect();
   try{
     await c.query('BEGIN');
     const cas=await c.query('SELECT revision,operational_revision FROM deal.cases WHERE id=$1 FOR UPDATE',[arg]);
     const owner=await c.query("SELECT username FROM deal.members WHERE case_id=$1 AND role='owner'",[arg]);
     const next=await c.query('SELECT active FROM deal.users WHERE username=$1',[target]);
     if(!cas.rowCount||!owner.rowCount||!next.rows[0]?.active||owner.rows[0].username===target)throw Error('Invalid owner transfer.');
     await c.query("UPDATE deal.members SET role='editor' WHERE case_id=$1 AND role='owner'",[arg]);
     await c.query("INSERT INTO deal.members(case_id,username,role) VALUES ($1,$2,'owner') ON CONFLICT(case_id,username) DO UPDATE SET role='owner'",[arg,target]);
     await c.query("INSERT INTO deal.audit(actor,case_id,action,permission,revision,operational_revision,member,member_role) VALUES ('account-admin',$1,'owner.transfer','manage',$2,$3,$4,'owner')",[arg,cas.rows[0].revision,cas.rows[0].operational_revision,target]);
     await c.query('COMMIT');console.log('Case ownership transferred.');
   }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 } else {
   const c=await pool.connect();
   try{
     await c.query('BEGIN');
     await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 417))',[arg]);
     let credential;
     if(command==='issue'||command==='rotate'){
       credential=randomBytes(32).toString('hex');
       const digest=createHash('sha256').update(credential).digest('hex');
       if(command==='issue')await c.query('INSERT INTO deal.users(username,password_hash) VALUES ($1,$2)',[arg,digest]);
       else {const r=await c.query('UPDATE deal.users SET password_hash=$2 WHERE username=$1',[arg,digest]);if(!r.rowCount)throw Error('Account not found.');}
     }else{const r=await c.query('UPDATE deal.users SET active=$2 WHERE username=$1',[arg,command==='enable']);if(!r.rowCount)throw Error('Account not found.');}
     if(command!=='issue')await c.query('DELETE FROM deal.login_sessions WHERE username=$1',[arg]);
     await c.query("INSERT INTO deal.audit(actor,action,permission,member) VALUES ('account-admin',$1,'manage',$2)",['account.'+command,arg]);
     await c.query('COMMIT');
     if(credential)console.log('Store securely; shown only now.\nAccount: '+arg+'\nPassword: '+credential);
     else console.log('Account updated; sessions revoked.');
   }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }
}catch{console.error('Admin operation failed. Check role, schema, account name and connectivity. No credential is logged.');process.exitCode=1;}
finally{await pool.end();}
