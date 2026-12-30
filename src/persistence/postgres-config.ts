import { Pool } from 'pg';
import { readFileSync } from 'node:fs';

export function enterprisePool(env: NodeJS.ProcessEnv = process.env, variable = 'DATABASE_URL') {
  const value = env[variable];
  if (!value) throw Error(variable + ' is required.');
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || [...url.searchParams.keys()].length)
    throw Error('Use a PostgreSQL URL without query parameters; TLS is configured separately.');
  const insecure = env.DB_LOCAL_PLAINTEXT === '1';
  if (insecure && !['127.0.0.1','localhost','[::1]'].includes(url.hostname))
    throw Error('Plaintext PostgreSQL is only allowed on loopback.');
  return new Pool({connectionString:value, ssl:insecure ? false : {rejectUnauthorized:true,...(env.DB_CA_FILE ? {ca:readFileSync(env.DB_CA_FILE,'utf8')} : {})},
    max: 8, connectionTimeoutMillis:5000, idleTimeoutMillis:30000, statement_timeout:15000, application_name:'deal-scoping'});
}
