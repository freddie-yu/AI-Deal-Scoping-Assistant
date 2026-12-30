import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

export async function probeStorage(directory: string) {
  const temporary = join(directory, '.probe-' + randomUUID());
  const renamed = temporary + '.ready';
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(temporary, 'wx', 0o600);
    await file.writeFile('ready\n'); await file.sync(); await file.close(); file = undefined;
    await rename(temporary, renamed);
  } finally {
    if (file) await file.close().catch(() => undefined);
    await rm(temporary, { force: true }); await rm(renamed, { force: true });
  }
}

// JSON storage is deliberately single-process. Refuse a second writer, even after an unclean shutdown.
export async function acquireStorage(directory: string, kind: 'local' | 'private') {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || (kind === 'private' && process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    throw Error('Private storage must be an owner-only directory (0700), not a symbolic link.');
  const lockPath = join(directory, '.server.lock');
  let lock: Awaited<ReturnType<typeof open>>;
  try { lock = await open(lockPath, 'wx', 0o600); }
  catch { throw Error('Private storage is already locked or unavailable. Never remove the lock until the previous process is confirmed stopped.'); }
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await lock.close(); await rm(lockPath);
  };
  try {
    await lock.writeFile(String(process.pid) + '\n'); await lock.sync();
    const entries = await readdir(directory);
    const marker = '.private-storage';
    if (kind === 'local' && entries.includes(marker)) throw Error('Private data cannot be opened in local demo mode.');
    if (kind === 'private' && !entries.includes(marker)) {
      if (entries.some(name => name !== '.server.lock')) throw Error('Private deployment requires a new empty data directory or a restored private backup.');
      const file = await open(join(directory, marker), 'wx', 0o600);
      try { await file.writeFile('private-storage-v1\n'); await file.sync(); } finally { await file.close(); }
    }
    await probeStorage(directory);
  }
  catch (error) { await release(); throw error; }
  return release;
}
