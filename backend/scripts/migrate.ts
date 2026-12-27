import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('DATABASE_URL is required to run migrations.');
    process.exit(1);
  }

  const migrationPath = path.resolve(__dirname, '../db/migrations/001_create_product_mappings.sql');
  const sql = await readFile(migrationPath, 'utf8');

  const pool = new pg.Pool({ connectionString: databaseUrl });
  try {
    await pool.query(sql);
    console.log('Migration applied successfully: 001_create_product_mappings.sql');
  } finally {
    await pool.end();
  }
}

void main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
