import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PostgresProductMappingRepository } from '../src/mappings/repository.js';
import { validateMappingPatch } from '../src/mappings/validation.js';
import type { ProductLanguage, ProductType } from '../src/types.js';

interface SeedEntry {
  tcgplayerId: number;
  title: string;
  categoryId?: number | null;
  setName?: string | null;
  productType?: ProductType;
  isSealed?: boolean | null;
  language?: ProductLanguage;
  upc?: string | null;
  asin?: string | null;
  manapoolId?: string | null;
  verifiedUrls?: {
    ebay?: string | null;
    bestbuy?: string | null;
    walmart?: string | null;
    amazon?: string | null;
    lgs?: string[];
  };
}

const DEFAULT_SEED: SeedEntry[] = [
  {
    tcgplayerId: 236353,
    title: 'Modern Horizons 2 - Set Booster Box',
    categoryId: 1,
    setName: 'Modern Horizons 2',
    productType: 'set_booster_box',
    isSealed: true,
    language: 'en',
    upc: '0630509992348'.slice(1), // placeholder replaced if --file provided
  },
];

// Keep default seed strictly valid GS1 UPCs.
DEFAULT_SEED[0]!.upc = '0195166201856';

function parseArgs(argv: string[]): { filePath: string | null } {
  const fileIndex = argv.indexOf('--file');
  if (fileIndex !== -1 && argv[fileIndex + 1]) {
    return { filePath: path.resolve(argv[fileIndex + 1]!) };
  }
  return { filePath: null };
}

function parseCsv(content: string): SeedEntry[] {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0]!.split(',').map((h) => h.trim());
  const rows: SeedEntry[] = [];

  for (const line of lines.slice(1)) {
    const values = line.split(',').map((v) => v.trim());
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      record[h] = values[idx] ?? '';
    });
    const tcgplayerId = Number.parseInt(record.tcgplayer_id ?? record.tcgplayerId ?? '', 10);
    if (!Number.isFinite(tcgplayerId) || tcgplayerId <= 0) continue;
    rows.push({
      tcgplayerId,
      title: record.title || `TCGplayer #${tcgplayerId}`,
      categoryId: record.category_id ? Number.parseInt(record.category_id, 10) : null,
      setName: record.set_name || null,
      upc: record.upc || null,
      asin: record.asin || null,
      manapoolId: record.manapool_id || null,
    });
  }
  return rows;
}

async function loadEntries(filePath: string | null): Promise<SeedEntry[]> {
  if (!filePath) return DEFAULT_SEED;
  const content = await readFile(filePath, 'utf8');
  if (filePath.toLowerCase().endsWith('.csv')) {
    return parseCsv(content);
  }
  const parsed = JSON.parse(content) as unknown;
  return Array.isArray(parsed) ? (parsed as SeedEntry[]) : [];
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('DATABASE_URL is required to run seed.');
    process.exit(1);
  }

  const { filePath } = parseArgs(process.argv.slice(2));
  const entries = await loadEntries(filePath);
  const repo = new PostgresProductMappingRepository(databaseUrl);

  await repo.init();
  try {
    let seeded = 0;
    for (const entry of entries) {
      await repo.ensureBaseline({
        tcgplayerId: entry.tcgplayerId,
        title: entry.title,
        categoryId: entry.categoryId ?? null,
        setName: entry.setName ?? null,
        productType: entry.productType ?? 'unknown',
        isSealed: entry.isSealed ?? null,
        language: entry.language ?? 'en',
      });

      const validation = validateMappingPatch({
        upc: entry.upc,
        asin: entry.asin,
        manapoolId: entry.manapoolId,
        productType: entry.productType,
        language: entry.language,
        verifiedUrls: entry.verifiedUrls,
      });

      if (!validation.ok) {
        console.warn(`Skipping invalid seed entry ${entry.tcgplayerId}: ${validation.message}`);
        continue;
      }

      if (Object.keys(validation.patch).length > 0) {
        await repo.applyUserOverride(entry.tcgplayerId, validation.patch);
      }
      seeded += 1;
    }
    console.log(`Seeded ${seeded} product mapping record(s).`);
  } finally {
    await repo.close();
  }
}

void main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
