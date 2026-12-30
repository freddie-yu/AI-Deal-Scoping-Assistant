import { createHash, randomBytes } from 'node:crypto';
const password = randomBytes(32).toString('hex');
console.log('Operator password (save in your password manager; do not commit):\n' + password);
console.log('\nAPP_PASSWORD_SHA256=' + createHash('sha256').update(password).digest('hex'));
