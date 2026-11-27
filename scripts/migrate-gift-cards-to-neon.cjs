// One-time migration. Source is read-only; destination must have no gift-card schema.
// Run with --execute only after checking both database URLs in .env.local.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseEnv } = require('node:util');
const postgres = require('postgres');

const tables = ['schema_migrations', 'stripe_purchases', 'gift_cards', 'email_operations', 'stripe_webhook_events', 'maintenance_audit_log'];
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const tableName = name => `gift_card_internal."${name}"`;
async function snapshot(sql) {
  const result = {};
  for (const table of tables) {
    // Text JSON retains PostgreSQL timestamp precision and encodes bytea losslessly.
    const rows = await sql.unsafe(`SELECT to_jsonb(t)::text AS payload FROM ${tableName(table)} t ORDER BY ${table === 'schema_migrations' ? 'filename' : 'id'}`);
    result[table] = rows.map(row => row.payload);
  }
  return result;
}
async function main() {
  const env = parseEnv(fs.readFileSync('.env.local', 'utf8'));
  const sourceUrl = new URL(env.SUPABASE_SOURCE_DATABASE_URL);
  const targetUrl = new URL(env.DATABASE_MIGRATION_URL);
  if (!sourceUrl.hostname.endsWith('.supabase.com') && !sourceUrl.hostname.endsWith('.supabase.co')) throw Error('Invalid source provider');
  if (!targetUrl.hostname.endsWith('.neon.tech') || targetUrl.hostname.includes('-pooler')) throw Error('Target must be Neon direct connection');
  const source = postgres(sourceUrl.toString(), { prepare: false, max: 1, connect_timeout: 20 });
  const target = postgres(targetUrl.toString(), { prepare: false, max: 1, connect_timeout: 20 });
  try {
    const data = await source.begin('isolation level repeatable read read only', async tx => {
      for (const table of ['stripe_purchases', 'email_operations', 'stripe_webhook_events']) {
        const [row] = await tx.unsafe(`SELECT count(*)::int AS n FROM ${tableName(table)} WHERE processing_lease_expires_at > now()`);
        if (row.n) throw Error('Active source lease: abort migration');
      }
      return snapshot(tx);
    });
    const files = fs.readdirSync('drizzle/migrations').filter(f => f.endsWith('.sql')).sort();
    const applied = data.schema_migrations.map(r => JSON.parse(r).filename).sort();
    if (JSON.stringify(files) !== JSON.stringify(applied)) throw Error('Source migration history differs from repository');
    const summary = Object.fromEntries(tables.map(t => [t, { rows: data[t].length, sha256: hash(JSON.stringify(data[t])) }]));
    console.log(JSON.stringify({ sourceInventory: summary }));
    if (!process.argv.includes('--execute')) return;
    const backupDir = path.join('.gift-card-outbox', 'database-backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `supabase-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    const backup = JSON.stringify({ version: 1, createdAt: new Date().toISOString(), data, migrations: files.map(name => ({ name, sql: fs.readFileSync(path.join('drizzle/migrations', name), 'utf8') })) });
    fs.writeFileSync(backupPath, backup, { flag: 'wx', mode: 0o600 });
    if (hash(fs.readFileSync(backupPath)) !== hash(backup)) throw Error('Backup verification failed');
    console.log(JSON.stringify({ backupPath, backupVerified: true }));
    await target.begin(async tx => {
      await tx`SET LOCAL lock_timeout = '10s'`;
      const [existing] = await tx`SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='gift_card_internal') AS present`;
      if (existing.present) throw Error('Destination schema exists: abort rather than overwrite');
      for (const name of files) await tx.unsafe(fs.readFileSync(path.join('drizzle/migrations', name), 'utf8'));
      await tx`CREATE TABLE gift_card_internal.schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
      for (const table of tables) {
        for (const payload of data[table]) {
          await tx.unsafe(`INSERT INTO ${tableName(table)} SELECT * FROM jsonb_populate_record(NULL::${tableName(table)}, $1::text::jsonb)`, [payload]);
        }
      }
      const restored = await snapshot(tx);
      for (const table of tables) {
        if (hash(JSON.stringify(restored[table])) !== summary[table].sha256) throw Error(`Restoration differs for ${table}; rolling back`);
      }
      // Check PDF bytes against the original application's stored hashes.
      const pdfs = await tx`SELECT pdf_bytes, pdf_sha256 FROM gift_card_internal.gift_cards`;
      for (const pdf of pdfs) if (hash(pdf.pdf_bytes) !== pdf.pdf_sha256) throw Error('PDF integrity verification failed');
      console.log(JSON.stringify({ verifiedBeforeCommit: true, pdfsVerified: pdfs.length }));
    });
    console.log(JSON.stringify({ committed: true }));
    const sourceAfter = await source.begin('isolation level repeatable read read only', snapshot);
    console.log(JSON.stringify({ sourceUnchanged: tables.every(t => hash(JSON.stringify(sourceAfter[t])) === summary[t].sha256) }));
  } finally {
    await Promise.all([source.end({ timeout: 5 }), target.end({ timeout: 5 })]);
  }
}
main().catch(error => {
  // Database error messages may contain row contents or credentials: don't print them.
  console.error(JSON.stringify({ migrationFailed: true, code: error.code || null, reason: error.code ? 'Database operation failed; transaction rolled back if not committed' : error.message }));
  process.exitCode = 1;
});
