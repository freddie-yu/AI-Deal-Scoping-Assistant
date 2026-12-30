// A stopped-service copy with integrity manifest. Use an encrypted, access-controlled destination.
import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { acquireStorage } from '../dist/server/server/storage.js';
import { ScopingSessionSchema } from '../dist/server/domain/index.js';
import { validateScopeIntegrity } from '../dist/server/validation/scope-integrity.js';

const [command, source, destination, ...rest] = process.argv.slice(2);
const manifestName = 'BACKUP-SHA256.json';
const marker = '.private-storage';
const dataPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(?:\.previous)?\.json$/;
const hash = value => createHash('sha256').update(value).digest('hex');
function inside(a, b) { const r=relative(a,b);return !r || (!r.startsWith('..'+sep)&&r!=='..'&&!isAbsolute(r)); }
async function inspect(dir, allowedOther) {
  const names=(await readdir(dir)).filter(name=>!allowedOther.includes(name)).sort();
  if (!names.includes(marker)) throw Error('Source is not a private storage directory.');
  const result={};
  for(const name of names) {
    if (name!==marker&&!dataPattern.test(name)) throw Error('Unexpected file in storage. Inspect before backing up or restoring.');
    if (!(await lstat(join(dir,name))).isFile()) throw Error('Only regular files can be copied.');
    const bytes=await readFile(join(dir,name));
    if(name===marker){if(bytes.toString('utf8')!=='private-storage-v1\n')throw Error('Unrecognized private storage marker.');}
    else {const s=ScopingSessionSchema.parse(JSON.parse(bytes.toString('utf8')));validateScopeIntegrity(s);if(s.id!==name.split('.')[0]||s.providerMode!=='PILOT')throw Error('Invalid case identity or mode.');}
    result[name]=hash(bytes);
  }
  return result;
}
async function copyVerified(from,to,manifest) {
  await mkdir(to,{mode:0o700}); // refuse pre-existing destination; do not overwrite any case
  for(const name of Object.keys(manifest)){
    await copyFile(join(from,name),join(to,name));
    if(hash(await readFile(join(to,name)))!==manifest[name])throw Error('Copied file failed integrity verification. Destination is incomplete; retain source.');
  }
}
try {
  if (!['backup','restore'].includes(command)||!source||!destination||rest.length||!isAbsolute(source)||!isAbsolute(destination))throw Error('Usage: node scripts/private-backup.mjs backup|restore ABSOLUTE_SOURCE ABSOLUTE_NEW_DESTINATION');
  const src=resolve(source),dst=resolve(destination);
  if(inside(src,dst)||inside(dst,src))throw Error('Source and destination must be separate directories.');
  const info=await lstat(src);if(!info.isDirectory()||(process.platform!=='win32'&&(info.mode&0o077)!==0))throw Error('Source must be a private owner-only directory.');
  if(command==='backup'){
    // Never create a marker on a non-private directory via backup.
    if(!(await readdir(src)).includes(marker))throw Error('Source is not a private storage directory.');
    const release=await acquireStorage(src,'private');
    try{const manifest=await inspect(src,['.server.lock']);await copyVerified(src,dst,manifest);await writeFile(join(dst,manifestName),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});}
    finally{await release();}
  }else{
    const actual=await inspect(src,[manifestName]);
    const recorded=JSON.parse(await readFile(join(src,manifestName),'utf8'));
    if(JSON.stringify(actual)!==JSON.stringify(recorded))throw Error('Backup manifest does not match source files; restore refused.');
    await copyVerified(src,dst,actual);
    await inspect(dst,[]);
  }
  console.log(command==='backup'?'Backup copied and verified. Keep it encrypted and separate from the host.':'Backup restored to a new directory and validated. Start a separate service and verify before switching.');
}catch(error){console.error(error instanceof Error?error.message:'Backup or restore failed.');process.exitCode=1;}
