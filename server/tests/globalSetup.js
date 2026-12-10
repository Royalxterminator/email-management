import { execSync } from 'node:child_process';
import dotenv from 'dotenv';
export default function setup() {
  const env = dotenv.parse(require_file('.env.test'));
  if (!env.DATABASE_URL.includes('mailstock_test')) throw new Error('Refusing to run tests against a non-test database');
  execSync('npx prisma migrate deploy', { stdio: 'ignore', env: { ...process.env, ...env } });
}
import fs from 'node:fs';
function require_file(p) { return fs.readFileSync(p); }
