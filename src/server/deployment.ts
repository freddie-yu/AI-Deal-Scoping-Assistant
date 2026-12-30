import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import type { EnterpriseRepository } from '../persistence/enterprise-repository.js';
import type { Request, Response, NextFunction } from 'express';

export type AccessPolicy =
  | { kind: 'local' }
  | { kind: 'enterprise'; origin: URL; repository: EnterpriseRepository; ready: () => Promise<void> }
  | { kind: 'private'; origin: URL; operator: string; passwordHash: string; ready: () => Promise<void> };

export type DeploymentConfig =
  | { kind: 'local'; dataDir: string; host: '127.0.0.1'; port: 3001 }
  | { kind: 'enterprise'; host: string; port: number; origin: URL; certFile: string; keyFile: string }
  | { kind: 'private'; dataDir: string; host: string; port: number; origin: URL; operator: string; passwordHash: string; certFile: string; keyFile: string };

export function deploymentConfig(env: NodeJS.ProcessEnv): DeploymentConfig {
  const mode = env.APP_MODE ?? (env.NODE_ENV === 'production' ? '' : 'local');
  if (mode === 'local') return { kind: 'local', dataDir: env.DATA_DIR ?? '.data', host: '127.0.0.1', port: 3001 };
  if (mode !== 'private' && mode !== 'enterprise') throw Error('Set APP_MODE=enterprise or private for HTTPS deployment, or APP_MODE=local for loopback development.');
  const required = (key: string) => {
    const value = env[key]?.trim();
    if (!value) throw Error(`Missing required deployment setting: ${key}`);
    return value;
  };
  const origin = new URL(required('APP_ORIGIN'));
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash)
    throw Error('APP_ORIGIN must be an HTTPS origin without a path, credentials, query or fragment.');
  const certFile = required('TLS_CERT_FILE'), keyFile = required('TLS_KEY_FILE');
  if (![certFile, keyFile].every(isAbsolute)) throw Error('TLS files must be absolute paths.');
  const host = env.APP_BIND?.trim() || '127.0.0.1';
  if (isIP(host) !== 4) throw Error('APP_BIND must be an IPv4 address. Keep the default loopback unless private network access is intended.');
  const port = Number(origin.port || '443');
  if (port < 1 || port > 65535) throw Error('APP_ORIGIN must specify a valid TCP port.');
  if (mode === 'enterprise') return { kind: 'enterprise', origin, host, port, certFile, keyFile };
  const dataDir=required('DATA_DIR');
  if(!isAbsolute(dataDir)) throw Error('DATA_DIR must be an absolute path.');
  const operator = env.APP_OPERATOR?.trim() || 'operator';
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(operator)) throw Error('APP_OPERATOR must be a simple operator name.');
  const passwordHash = required('APP_PASSWORD_SHA256');
  if (!/^[a-f0-9]{64}$/.test(passwordHash)) throw Error('APP_PASSWORD_SHA256 must be a lowercase 64-character SHA-256 digest.');
  return { kind: 'private', origin, dataDir, host, port, operator, passwordHash, certFile, keyFile };
}

const failure = (res: Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } });
const hash = (value: string) => createHash('sha256').update(value).digest();

export function accessBoundary(policy: AccessPolicy) {
  const expectedUser = policy.kind === 'private' ? hash(policy.operator) : null;
  const expectedPassword = policy.kind === 'private' ? Buffer.from(policy.passwordHash, 'hex') : null;
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (policy.kind === 'local') {
      if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(req.hostname)) {
        failure(res, 403, 'FORBIDDEN', 'Local access only.'); return;
      }
      const origin = req.get('origin');
      const allowed = ['http://127.0.0.1:3001', 'http://localhost:3001', 'http://127.0.0.1:5173', 'http://localhost:5173'];
      if (origin && !allowed.includes(origin)) { failure(res, 403, 'FORBIDDEN', 'Unexpected request origin.'); return; }
      if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
      next(); return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    // Direct HTTPS only. Never trust client-supplied Forwarded/X-Forwarded-* headers.
    if (!req.secure || req.get('host')?.toLowerCase() !== policy.origin.host.toLowerCase()) {
      failure(res, 403, 'FORBIDDEN', 'Use the configured HTTPS origin.'); return;
    }
    const origin = req.get('origin');
    const safe = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
    if ((origin !== undefined && origin !== policy.origin.origin) || (!safe && origin !== policy.origin.origin)) {
      failure(res, 403, 'FORBIDDEN', 'A matching Origin is required for writes.'); return;
    }
    if(policy.kind==='enterprise') {next();return;}
    const authorization = req.get('authorization') ?? '';
    let username = '', password = '';
    if (authorization.length <= 512 && /^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization)) {
      const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
      const colon = decoded.indexOf(':');
      if (colon >= 0) { username = decoded.slice(0, colon); password = decoded.slice(colon + 1); }
    }
    const validUser = timingSafeEqual(hash(username), expectedUser!);
    const validPassword = timingSafeEqual(hash(password), expectedPassword!);
    if (!validUser || !validPassword || !username || !/^[a-f0-9]{64}$/.test(password)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Deal Scoping", charset="UTF-8"');
      failure(res, 401, 'UNAUTHORIZED', 'Operator authentication required.'); return;
    }
    next();
  };
}
