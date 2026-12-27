import 'dotenv/config';
import { runCatalogSeed } from '../src/mappings/catalogSeeder.js';
import { PostgresProductMappingRepository } from '../src/mappings/repository.js';

function parseNumberList(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function getArgValue(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return undefined;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('DATABASE_URL is required to run db:seed:catalog.');
    process.exit(1);
  }

  const argv = process.argv.slice(2);
  const categories = parseNumberList(getArgValue(argv, '--categories'));
  const groupIds = parseNumberList(getArgValue(argv, '--groups'));
  const limitRaw = getArgValue(argv, '--limit-groups');
  const limitGroups = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
  const includeManaPool = !argv.includes('--no-manapool');

  const repo = new PostgresProductMappingRepository(databaseUrl);
  await repo.init();
  try {
    const summary = await runCatalogSeed(repo, {
      categories: categories.length > 0 ? categories : [1],
      groupIds: groupIds.length > 0 ? groupIds : undefined,
      limitGroups: limitGroups && Number.isFinite(limitGroups) && limitGroups > 0 ? limitGroups : undefined,
      includeManaPool,
      manapoolBaseUrl: process.env.MANAPOOL_BASE_URL?.trim() || undefined,
    });
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await repo.close();
  }
}

void main().catch((err) => {
  console.error('Catalog seed failed:', err);
  process.exit(1);
});
