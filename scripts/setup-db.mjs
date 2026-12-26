// Apply sql/*.sql to the shared ScreenCut database, in order.
// Reads DATABASE_URL from the environment or from
// ~/workspace/vault-migration/.env (the desk's copy). Never
// prints the URL.
import { readFileSync, readdirSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

let url = (process.env.DATABASE_URL || '').trim();
if (!url) {
  const env = readFileSync('/home/hatch/workspace/vault-migration/.env', 'utf8');
  url = env.match(/DATABASE_URL=(\S+)/)[1];
}
const sql = neon(url);
const files = readdirSync(new URL('../sql/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
for (const file of files) {
  const text = readFileSync(new URL(`../sql/${file}`, import.meta.url), 'utf8');
  // Split on statement boundaries; the DDL here is plain
  // CREATE TABLE / INDEX statements with no embedded semicolons
  // in strings.
  for (const statement of text.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) {
    await sql.query(statement);
  }
  console.log(`applied ${file}`);
}
const check = await sql.query(
  `SELECT table_name FROM information_schema.tables WHERE table_name IN ('plug_quotes','plug_runs') ORDER BY table_name`
);
console.log('tables present:', check.map((r) => r.table_name).join(', '));
