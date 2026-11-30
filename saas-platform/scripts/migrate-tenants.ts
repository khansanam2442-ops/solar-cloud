import fs from 'fs';
import path from 'path';
import { controlDb } from '../server/db/controlPool';
import { runSqlMigrationAcrossTenants } from '../server/services/provisioningService';

async function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--file');
  const filePath = fileIdx >= 0 ? args[fileIdx + 1] : '';
  const nameIdx = args.indexOf('--name');
  const migrationName = nameIdx >= 0 ? args[nameIdx + 1] : (filePath ? path.basename(filePath) : '');

  if (!filePath || !fs.existsSync(path.resolve(process.cwd(), filePath))) {
    console.error('Usage: npm run migrate:tenants -- --file ./migrations/example.sql --name 2026_11_update');
    process.exit(1);
  }

  const init = await controlDb.init();
  if (!init.connected) {
    console.error('Control DB connection failed:', init.error);
    process.exit(1);
  }

  const sql = fs.readFileSync(path.resolve(process.cwd(), filePath), 'utf8');
  const results = await runSqlMigrationAcrossTenants({
    migrationName,
    sql,
    executedBy: 'cli:migrate-tenants'
  });

  console.table(results);
  const failed = results.filter(r => r.status === 'FAILED');
  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('[migrate:tenants error]', err?.message || err);
  process.exit(1);
});
