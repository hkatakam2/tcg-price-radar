import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { ProductLanguage, ProductType } from '../types.js';
import type {
  AutoEnrichmentPatch,
  BaselineMappingInput,
  CatalogSeedItemResult,
  CatalogSeedRecord,
  MappingFieldKey,
  MatchSource,
  ProductMapping,
  ProductMappingPatch,
  VerifiedUrls,
} from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ProductMappingRepository {
  readonly mode: 'postgres' | 'memory';
  init(): Promise<void>;
  close(): Promise<void>;
  getByTcgplayerId(tcgplayerId: number): Promise<ProductMapping | null>;
  ensureBaseline(input: BaselineMappingInput): Promise<ProductMapping>;
  applyUserOverride(tcgplayerId: number, patch: ProductMappingPatch): Promise<ProductMapping>;
  applyAutoEnrichment(
    tcgplayerId: number,
    enrichment: AutoEnrichmentPatch,
  ): Promise<ProductMapping | null>;
  applyCatalogSeed(record: CatalogSeedRecord): Promise<CatalogSeedItemResult>;
  recordUpcZeroHit(tcgplayerId: number): Promise<ProductMapping | null>;
  resetUpcZeroHits(tcgplayerId: number): Promise<void>;
  quarantineBadUpc(
    tcgplayerId: number,
    badUpc: string,
    reason: string,
  ): Promise<ProductMapping | null>;
  resetField(tcgplayerId: number, field: MappingFieldKey): Promise<ProductMapping | null>;
}

function cloneVerifiedUrls(urls: VerifiedUrls | null | undefined): VerifiedUrls {
  if (!urls || typeof urls !== 'object') return {};
  const out: VerifiedUrls = {};
  if ('ebay' in urls && urls.ebay !== undefined) out.ebay = urls.ebay;
  if ('bestbuy' in urls && urls.bestbuy !== undefined) out.bestbuy = urls.bestbuy;
  if ('walmart' in urls && urls.walmart !== undefined) out.walmart = urls.walmart;
  if ('amazon' in urls && urls.amazon !== undefined) out.amazon = urls.amazon;
  if (Array.isArray(urls.lgs)) out.lgs = [...urls.lgs];
  return out;
}

function cloneMapping(mapping: ProductMapping): ProductMapping {
  return {
    ...mapping,
    altUpcs: [...mapping.altUpcs],
    quarantinedUpcs: [...mapping.quarantinedUpcs],
    verifiedUrls: cloneVerifiedUrls(mapping.verifiedUrls),
    verifiedFields: [...mapping.verifiedFields],
  };
}

function recomputeMatchSource(mapping: ProductMapping): MatchSource {
  if (mapping.verifiedFields.length > 0) return 'user_verified';
  if (mapping.upc) return 'upc_resolved';
  return 'auto';
}

function dedupePush(list: string[], value: string): boolean {
  if (!value || list.includes(value)) return false;
  list.push(value);
  return true;
}

function mergeUserPatch(
  existing: ProductMapping,
  patch: ProductMappingPatch,
): {
  next: ProductMapping;
  changedFields: Record<string, unknown>;
  previousValues: Record<string, unknown>;
} {
  const verifiedSet = new Set(existing.verifiedFields);
  const changedFields: Record<string, unknown> = {};
  const previousValues: Record<string, unknown> = {};
  const next: ProductMapping = cloneMapping(existing);

  if ('upc' in patch) {
    previousValues.upc = existing.upc;
    changedFields.upc = patch.upc ?? null;
    next.upc = patch.upc ?? null;
    next.upcZeroHits = 0;
    if (next.upc) {
      verifiedSet.add('upc');
      next.quarantinedUpcs = next.quarantinedUpcs.filter((u) => u !== next.upc);
    } else {
      verifiedSet.delete('upc');
    }
  }

  if ('asin' in patch) {
    previousValues.asin = existing.asin;
    changedFields.asin = patch.asin ?? null;
    next.asin = patch.asin ?? null;
    if (next.asin) verifiedSet.add('asin');
    else verifiedSet.delete('asin');
  }

  if ('manapoolId' in patch) {
    previousValues.manapool_id = existing.manapoolId;
    changedFields.manapool_id = patch.manapoolId ?? null;
    next.manapoolId = patch.manapoolId ?? null;
    if (next.manapoolId) verifiedSet.add('manapool_id');
    else verifiedSet.delete('manapool_id');
  }

  if ('productType' in patch && patch.productType !== undefined) {
    previousValues.product_type = existing.productType;
    changedFields.product_type = patch.productType;
    next.productType = patch.productType;
    verifiedSet.add('product_type');
  }

  if ('language' in patch && patch.language !== undefined) {
    previousValues.language = existing.language;
    changedFields.language = patch.language;
    next.language = patch.language;
    verifiedSet.add('language');
  }

  if (patch.verifiedUrls) {
    const mergedUrls = cloneVerifiedUrls(existing.verifiedUrls);
    const prevUrls: Record<string, unknown> = {};
    const nextUrls: Record<string, unknown> = {};

    for (const portal of ['ebay', 'bestbuy', 'walmart', 'amazon'] as const) {
      if (!(portal in patch.verifiedUrls)) continue;
      prevUrls[portal] = existing.verifiedUrls[portal] ?? null;
      const val = patch.verifiedUrls[portal] ?? null;
      nextUrls[portal] = val;
      if (val) {
        mergedUrls[portal] = val;
        verifiedSet.add(`verified_urls.${portal}`);
      } else {
        delete mergedUrls[portal];
        verifiedSet.delete(`verified_urls.${portal}`);
      }
    }

    if ('lgs' in patch.verifiedUrls) {
      prevUrls.lgs = existing.verifiedUrls.lgs ?? [];
      const arr = patch.verifiedUrls.lgs ?? [];
      nextUrls.lgs = arr;
      if (arr.length > 0) {
        mergedUrls.lgs = [...arr];
        verifiedSet.add('verified_urls.lgs');
      } else {
        delete mergedUrls.lgs;
        verifiedSet.delete('verified_urls.lgs');
      }
    }

    if (Object.keys(nextUrls).length > 0) {
      previousValues.verified_urls = prevUrls;
      changedFields.verified_urls = nextUrls;
      next.verifiedUrls = mergedUrls;
    }
  }

  next.verifiedFields = Array.from(verifiedSet).sort();
  next.matchSource = recomputeMatchSource(next);
  next.updatedAt = new Date().toISOString();

  return { next, changedFields, previousValues };
}

function applyEnrichmentToRecord(
  existing: ProductMapping,
  enrichment: AutoEnrichmentPatch,
): { next: ProductMapping; changedFields: Record<string, unknown> } | null {
  const verifiedSet = new Set(existing.verifiedFields);
  const quarantinedSet = new Set(existing.quarantinedUpcs);
  const changedFields: Record<string, unknown> = {};
  const next = cloneMapping(existing);

  if (enrichment.upc && !verifiedSet.has('upc') && !quarantinedSet.has(enrichment.upc)) {
    if (!existing.upc) {
      next.upc = enrichment.upc;
      next.upcZeroHits = 0;
      changedFields.upc = enrichment.upc;
    } else if (enrichment.upc !== existing.upc && dedupePush(next.altUpcs, enrichment.upc)) {
      changedFields.alt_upcs = [...next.altUpcs];
    }
  }

  if (Array.isArray(enrichment.altUpcs) && enrichment.altUpcs.length > 0) {
    let added = false;
    for (const candidate of enrichment.altUpcs) {
      if (
        !candidate ||
        candidate === next.upc ||
        quarantinedSet.has(candidate)
      ) {
        continue;
      }
      if (dedupePush(next.altUpcs, candidate)) {
        added = true;
      }
    }
    if (added) {
      changedFields.alt_upcs = [...next.altUpcs];
    }
  }

  if (enrichment.asin && !verifiedSet.has('asin') && !existing.asin) {
    next.asin = enrichment.asin;
    changedFields.asin = enrichment.asin;
  }
  if (enrichment.manapoolId && !verifiedSet.has('manapool_id') && !existing.manapoolId) {
    next.manapoolId = enrichment.manapoolId;
    changedFields.manapool_id = enrichment.manapoolId;
  }

  if (Object.keys(changedFields).length === 0) {
    return null;
  }

  next.matchSource = recomputeMatchSource(next);
  next.updatedAt = new Date().toISOString();
  return { next, changedFields };
}

function applyCatalogSeedToRecord(
  existing: ProductMapping,
  record: CatalogSeedRecord,
): {
  next: ProductMapping;
  changedFields: Record<string, unknown>;
  result: CatalogSeedItemResult;
} {
  const verifiedSet = new Set(existing.verifiedFields);
  const quarantinedSet = new Set(existing.quarantinedUpcs);
  const changedFields: Record<string, unknown> = {};
  const next = cloneMapping(existing);
  let skippedUserVerified = false;
  let upcAdded = false;
  let altUpcAdded = false;
  let manapoolAdded = false;

  if (!existing.categoryId && record.categoryId) {
    next.categoryId = record.categoryId;
    changedFields.category_id = record.categoryId;
  }
  if (!existing.setName && record.setName) {
    next.setName = record.setName;
    changedFields.set_name = record.setName;
  }
  if (existing.isSealed === null) {
    next.isSealed = record.isSealed;
    changedFields.is_sealed = record.isSealed;
  }
  if (!verifiedSet.has('product_type') && existing.productType === 'unknown' && record.productType !== 'unknown') {
    next.productType = record.productType;
    changedFields.product_type = record.productType;
  }

  if (record.upc) {
    if (verifiedSet.has('upc')) {
      skippedUserVerified = true;
    } else if (!quarantinedSet.has(record.upc)) {
      if (!next.upc) {
        next.upc = record.upc;
        next.upcZeroHits = 0;
        changedFields.upc = record.upc;
        upcAdded = true;
      } else if (record.upc !== next.upc && dedupePush(next.altUpcs, record.upc)) {
        changedFields.alt_upcs = [...next.altUpcs];
        altUpcAdded = true;
      }
    }
  }

  if (Array.isArray(record.altUpcs)) {
    for (const alt of record.altUpcs) {
      if (!alt || alt === next.upc || quarantinedSet.has(alt)) continue;
      if (dedupePush(next.altUpcs, alt)) {
        changedFields.alt_upcs = [...next.altUpcs];
        altUpcAdded = true;
      }
    }
  }

  if (record.manapoolId) {
    if (verifiedSet.has('manapool_id')) {
      skippedUserVerified = true;
    } else if (!next.manapoolId) {
      next.manapoolId = record.manapoolId;
      changedFields.manapool_id = record.manapoolId;
      manapoolAdded = true;
    }
  }

  if (!existing.catalogSource || existing.catalogSource !== record.catalogSource) {
    if (Object.keys(changedFields).length > 0 || !existing.catalogSource) {
      next.catalogSource = record.catalogSource;
      changedFields.catalog_source = record.catalogSource;
    }
  }

  next.matchSource = recomputeMatchSource(next);
  if (Object.keys(changedFields).length > 0) {
    next.updatedAt = new Date().toISOString();
  }

  return {
    next,
    changedFields,
    result: {
      seeded: Object.keys(changedFields).length > 0,
      skippedUserVerified,
      upcAdded,
      altUpcAdded,
      manapoolAdded,
    },
  };
}

function applyResetField(
  existing: ProductMapping,
  field: MappingFieldKey,
): { next: ProductMapping; previousValues: Record<string, unknown> } {
  const next = cloneMapping(existing);
  const verifiedSet = new Set(existing.verifiedFields);
  const previousValues: Record<string, unknown> = {};

  switch (field) {
    case 'upc':
      previousValues.upc = existing.upc;
      next.upc = null;
      next.upcZeroHits = 0;
      verifiedSet.delete('upc');
      break;
    case 'asin':
      previousValues.asin = existing.asin;
      next.asin = null;
      verifiedSet.delete('asin');
      break;
    case 'manapool_id':
      previousValues.manapool_id = existing.manapoolId;
      next.manapoolId = null;
      verifiedSet.delete('manapool_id');
      break;
    case 'product_type':
      previousValues.product_type = existing.productType;
      next.productType = 'unknown';
      verifiedSet.delete('product_type');
      break;
    case 'language':
      previousValues.language = existing.language;
      next.language = 'en';
      verifiedSet.delete('language');
      break;
    case 'verified_urls':
      previousValues.verified_urls = cloneVerifiedUrls(existing.verifiedUrls);
      next.verifiedUrls = {};
      for (const f of Array.from(verifiedSet)) {
        if (f.startsWith('verified_urls')) verifiedSet.delete(f);
      }
      break;
    case 'verified_urls.ebay':
    case 'verified_urls.bestbuy':
    case 'verified_urls.walmart':
    case 'verified_urls.amazon': {
      const portal = field.split('.')[1] as 'ebay' | 'bestbuy' | 'walmart' | 'amazon';
      previousValues[field] = existing.verifiedUrls[portal] ?? null;
      delete next.verifiedUrls[portal];
      verifiedSet.delete(field);
      break;
    }
    case 'verified_urls.lgs':
      previousValues[field] = existing.verifiedUrls.lgs ?? [];
      delete next.verifiedUrls.lgs;
      verifiedSet.delete(field);
      break;
  }

  next.verifiedFields = Array.from(verifiedSet).sort();
  next.matchSource = recomputeMatchSource(next);
  next.updatedAt = new Date().toISOString();
  return { next, previousValues };
}

export class InMemoryProductMappingRepository implements ProductMappingRepository {
  readonly mode = 'memory' as const;
  private readonly records = new Map<number, ProductMapping>();

  async init(): Promise<void> {
    // No-op for in-memory repository.
  }

  async close(): Promise<void> {
    // No-op for in-memory repository.
  }

  async getByTcgplayerId(tcgplayerId: number): Promise<ProductMapping | null> {
    const found = this.records.get(tcgplayerId);
    return found ? cloneMapping(found) : null;
  }

  async ensureBaseline(input: BaselineMappingInput): Promise<ProductMapping> {
    const existing = this.records.get(input.tcgplayerId);
    if (existing) {
      const verifiedSet = new Set(existing.verifiedFields);
      let changed = false;
      const next = cloneMapping(existing);

      if (input.title && !existing.title) {
        next.title = input.title;
        changed = true;
      }
      if (input.categoryId !== undefined && existing.categoryId === null && input.categoryId !== null) {
        next.categoryId = input.categoryId;
        changed = true;
      }
      if (input.setName && !existing.setName) {
        next.setName = input.setName;
        changed = true;
      }
      if (
        input.isSealed !== undefined &&
        existing.isSealed === null &&
        input.isSealed !== null
      ) {
        next.isSealed = input.isSealed;
        changed = true;
      }
      if (
        !verifiedSet.has('product_type') &&
        existing.productType === 'unknown' &&
        input.productType &&
        input.productType !== 'unknown'
      ) {
        next.productType = input.productType;
        changed = true;
      }
      if (
        !verifiedSet.has('language') &&
        existing.language === 'en' &&
        input.language &&
        input.language !== 'en'
      ) {
        next.language = input.language;
        changed = true;
      }

      if (changed) {
        next.updatedAt = new Date().toISOString();
        this.records.set(input.tcgplayerId, next);
      }
      return cloneMapping(next);
    }

    const now = new Date().toISOString();
    const created: ProductMapping = {
      tcgplayerId: input.tcgplayerId,
      categoryId: input.categoryId ?? null,
      title: input.title || `TCGplayer #${input.tcgplayerId}`,
      setName: input.setName ?? null,
      productType: input.productType ?? 'unknown',
      isSealed: input.isSealed ?? null,
      language: input.language ?? 'en',
      upc: null,
      altUpcs: [],
      quarantinedUpcs: [],
      upcZeroHits: 0,
      lastHealedAt: null,
      lastHealReason: null,
      catalogSource: null,
      asin: null,
      manapoolId: null,
      verifiedUrls: {},
      verifiedFields: [],
      matchSource: 'auto',
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(input.tcgplayerId, created);
    return cloneMapping(created);
  }

  async applyUserOverride(
    tcgplayerId: number,
    patch: ProductMappingPatch,
  ): Promise<ProductMapping> {
    const existing = await this.ensureBaseline({
      tcgplayerId,
      title: `TCGplayer #${tcgplayerId}`,
    });
    const { next } = mergeUserPatch(existing, patch);
    this.records.set(tcgplayerId, next);
    return cloneMapping(next);
  }

  async applyAutoEnrichment(
    tcgplayerId: number,
    enrichment: AutoEnrichmentPatch,
  ): Promise<ProductMapping | null> {
    const existing = this.records.get(tcgplayerId);
    if (!existing) return null;
    const updated = applyEnrichmentToRecord(existing, enrichment);
    if (!updated) return cloneMapping(existing);
    this.records.set(tcgplayerId, updated.next);
    return cloneMapping(updated.next);
  }

  async applyCatalogSeed(record: CatalogSeedRecord): Promise<CatalogSeedItemResult> {
    const existing = await this.ensureBaseline({
      tcgplayerId: record.tcgplayerId,
      title: record.title,
      categoryId: record.categoryId,
      setName: record.setName,
      productType: record.productType,
      isSealed: record.isSealed,
      language: record.language ?? 'en',
    });
    const { next, result } = applyCatalogSeedToRecord(existing, record);
    this.records.set(record.tcgplayerId, next);
    return result;
  }

  async recordUpcZeroHit(tcgplayerId: number): Promise<ProductMapping | null> {
    const existing = this.records.get(tcgplayerId);
    if (!existing) return null;
    const next = cloneMapping(existing);
    next.upcZeroHits += 1;
    next.updatedAt = new Date().toISOString();
    this.records.set(tcgplayerId, next);
    return cloneMapping(next);
  }

  async resetUpcZeroHits(tcgplayerId: number): Promise<void> {
    const existing = this.records.get(tcgplayerId);
    if (!existing || existing.upcZeroHits === 0) return;
    const next = cloneMapping(existing);
    next.upcZeroHits = 0;
    next.updatedAt = new Date().toISOString();
    this.records.set(tcgplayerId, next);
  }

  async quarantineBadUpc(
    tcgplayerId: number,
    badUpc: string,
    reason: string,
  ): Promise<ProductMapping | null> {
    const existing = this.records.get(tcgplayerId);
    if (!existing) return null;
    // Never auto-quarantine a user-verified UPC.
    if (existing.verifiedFields.includes('upc')) {
      return cloneMapping(existing);
    }

    const next = cloneMapping(existing);
    dedupePush(next.quarantinedUpcs, badUpc);
    if (next.upc === badUpc) {
      next.upc = null;
    }
    next.altUpcs = next.altUpcs.filter((u) => u !== badUpc);
    next.upcZeroHits = 0;
    const now = new Date().toISOString();
    next.lastHealedAt = now;
    next.lastHealReason = reason;
    next.matchSource = recomputeMatchSource(next);
    next.updatedAt = now;
    this.records.set(tcgplayerId, next);
    return cloneMapping(next);
  }

  async resetField(
    tcgplayerId: number,
    field: MappingFieldKey,
  ): Promise<ProductMapping | null> {
    const existing = this.records.get(tcgplayerId);
    if (!existing) return null;
    const { next } = applyResetField(existing, field);
    this.records.set(tcgplayerId, next);
    return cloneMapping(next);
  }
}

interface MappingRow {
  tcgplayer_id: string | number;
  category_id: number | null;
  title: string;
  set_name: string | null;
  product_type: string;
  is_sealed: boolean | null;
  language: string;
  upc: string | null;
  alt_upcs: string[] | null;
  quarantined_upcs: string[] | null;
  upc_zero_hits: number | null;
  last_healed_at: Date | string | null;
  last_heal_reason: string | null;
  catalog_source: string | null;
  asin: string | null;
  manapool_id: string | null;
  verified_urls: VerifiedUrls | null;
  verified_fields: string[] | null;
  match_source: MatchSource;
  created_at: Date | string;
  updated_at: Date | string;
}

function rowToMapping(row: MappingRow): ProductMapping {
  return {
    tcgplayerId: Number(row.tcgplayer_id),
    categoryId: row.category_id,
    title: row.title,
    setName: row.set_name,
    productType: (row.product_type || 'unknown') as ProductType,
    isSealed: row.is_sealed,
    language: (row.language || 'en') as ProductLanguage,
    upc: row.upc,
    altUpcs: Array.isArray(row.alt_upcs) ? row.alt_upcs : [],
    quarantinedUpcs: Array.isArray(row.quarantined_upcs) ? row.quarantined_upcs : [],
    upcZeroHits: typeof row.upc_zero_hits === 'number' ? row.upc_zero_hits : 0,
    lastHealedAt: row.last_healed_at
      ? row.last_healed_at instanceof Date
        ? row.last_healed_at.toISOString()
        : String(row.last_healed_at)
      : null,
    lastHealReason: row.last_heal_reason ?? null,
    catalogSource: row.catalog_source ?? null,
    asin: row.asin,
    manapoolId: row.manapool_id,
    verifiedUrls: cloneVerifiedUrls(row.verified_urls),
    verifiedFields: Array.isArray(row.verified_fields) ? row.verified_fields : [],
    matchSource: row.match_source || 'auto',
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export class PostgresProductMappingRepository implements ProductMappingRepository {
  readonly mode = 'postgres' as const;
  private readonly pool: pg.Pool;

  constructor(databaseUrl: string) {
    this.pool = new pg.Pool({ connectionString: databaseUrl });
  }

  async init(): Promise<void> {
    const migrationsDir = path.resolve(__dirname, '../../db/migrations');
    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      await this.pool.query(sql);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async getByTcgplayerId(tcgplayerId: number): Promise<ProductMapping | null> {
    const result = await this.pool.query<MappingRow>(
      'SELECT * FROM product_mappings WHERE tcgplayer_id = $1',
      [tcgplayerId],
    );
    const row = result.rows[0];
    return row ? rowToMapping(row) : null;
  }

  async ensureBaseline(input: BaselineMappingInput): Promise<ProductMapping> {
    const insertResult = await this.pool.query<MappingRow>(
      `INSERT INTO product_mappings (
         tcgplayer_id, category_id, title, set_name, product_type, is_sealed, language
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (tcgplayer_id) DO NOTHING
       RETURNING *`,
      [
        input.tcgplayerId,
        input.categoryId ?? null,
        input.title || `TCGplayer #${input.tcgplayerId}`,
        input.setName ?? null,
        input.productType ?? 'unknown',
        input.isSealed ?? null,
        input.language ?? 'en',
      ],
    );

    if (insertResult.rows[0]) {
      return rowToMapping(insertResult.rows[0]);
    }

    const existing = await this.getByTcgplayerId(input.tcgplayerId);
    if (!existing) {
      throw new Error(`Failed to load product mapping ${input.tcgplayerId}`);
    }

    const verifiedSet = new Set(existing.verifiedFields);
    const nextCategoryId = existing.categoryId ?? input.categoryId ?? null;
    const nextSetName = existing.setName ?? input.setName ?? null;
    const nextIsSealed = existing.isSealed ?? input.isSealed ?? null;
    const nextProductType =
      !verifiedSet.has('product_type') &&
      existing.productType === 'unknown' &&
      input.productType &&
      input.productType !== 'unknown'
        ? input.productType
        : existing.productType;
    const nextLanguage =
      !verifiedSet.has('language') &&
      existing.language === 'en' &&
      input.language &&
      input.language !== 'en'
        ? input.language
        : existing.language;

    if (
      nextCategoryId === existing.categoryId &&
      nextSetName === existing.setName &&
      nextIsSealed === existing.isSealed &&
      nextProductType === existing.productType &&
      nextLanguage === existing.language
    ) {
      return existing;
    }

    const updateResult = await this.pool.query<MappingRow>(
      `UPDATE product_mappings
       SET category_id = $2,
           set_name = $3,
           is_sealed = $4,
           product_type = $5,
           language = $6,
           updated_at = NOW()
       WHERE tcgplayer_id = $1
       RETURNING *`,
      [
        input.tcgplayerId,
        nextCategoryId,
        nextSetName,
        nextIsSealed,
        nextProductType,
        nextLanguage,
      ],
    );
    return rowToMapping(updateResult.rows[0]!);
  }

  async applyUserOverride(
    tcgplayerId: number,
    patch: ProductMappingPatch,
  ): Promise<ProductMapping> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO product_mappings (tcgplayer_id, title)
         VALUES ($1, $2)
         ON CONFLICT (tcgplayer_id) DO NOTHING`,
        [tcgplayerId, `TCGplayer #${tcgplayerId}`],
      );

      const currentRes = await client.query<MappingRow>(
        'SELECT * FROM product_mappings WHERE tcgplayer_id = $1 FOR UPDATE',
        [tcgplayerId],
      );
      const existing = rowToMapping(currentRes.rows[0]!);
      const { next, changedFields, previousValues } = mergeUserPatch(existing, patch);

      const updatedRes = await client.query<MappingRow>(
        `UPDATE product_mappings
         SET upc = $2,
             quarantined_upcs = $3::text[],
             upc_zero_hits = $4,
             asin = $5,
             manapool_id = $6,
             product_type = $7,
             language = $8,
             verified_urls = $9::jsonb,
             verified_fields = $10::text[],
             match_source = $11,
             updated_at = NOW()
         WHERE tcgplayer_id = $1
         RETURNING *`,
        [
          tcgplayerId,
          next.upc,
          next.quarantinedUpcs,
          next.upcZeroHits,
          next.asin,
          next.manapoolId,
          next.productType,
          next.language,
          JSON.stringify(next.verifiedUrls),
          next.verifiedFields,
          next.matchSource,
        ],
      );

      if (Object.keys(changedFields).length > 0) {
        await client.query(
          `INSERT INTO mapping_audit_log (tcgplayer_id, action, changed_fields, previous_values)
           VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
          [
            tcgplayerId,
            'user_override',
            JSON.stringify(changedFields),
            JSON.stringify(previousValues),
          ],
        );
      }

      await client.query('COMMIT');
      return rowToMapping(updatedRes.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async applyAutoEnrichment(
    tcgplayerId: number,
    enrichment: AutoEnrichmentPatch,
  ): Promise<ProductMapping | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const currentRes = await client.query<MappingRow>(
        'SELECT * FROM product_mappings WHERE tcgplayer_id = $1 FOR UPDATE',
        [tcgplayerId],
      );
      if (!currentRes.rows[0]) {
        await client.query('COMMIT');
        return null;
      }

      const existing = rowToMapping(currentRes.rows[0]);
      const updated = applyEnrichmentToRecord(existing, enrichment);
      if (!updated) {
        await client.query('COMMIT');
        return existing;
      }

      const { next, changedFields } = updated;
      const savedRes = await client.query<MappingRow>(
        `UPDATE product_mappings
         SET upc = $2,
             alt_upcs = $3::text[],
             upc_zero_hits = $4,
             asin = $5,
             manapool_id = $6,
             match_source = $7,
             updated_at = NOW()
         WHERE tcgplayer_id = $1
         RETURNING *`,
        [
          tcgplayerId,
          next.upc,
          next.altUpcs,
          next.upcZeroHits,
          next.asin,
          next.manapoolId,
          next.matchSource,
        ],
      );

      await client.query(
        `INSERT INTO mapping_audit_log (tcgplayer_id, action, changed_fields, previous_values)
         VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
        [tcgplayerId, 'auto_enrich', JSON.stringify(changedFields), JSON.stringify(null)],
      );

      await client.query('COMMIT');
      return rowToMapping(savedRes.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async applyCatalogSeed(record: CatalogSeedRecord): Promise<CatalogSeedItemResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO product_mappings (
           tcgplayer_id, category_id, title, set_name, product_type, is_sealed, language
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tcgplayer_id) DO NOTHING`,
        [
          record.tcgplayerId,
          record.categoryId,
          record.title,
          record.setName,
          record.productType,
          record.isSealed,
          record.language ?? 'en',
        ],
      );

      const currentRes = await client.query<MappingRow>(
        'SELECT * FROM product_mappings WHERE tcgplayer_id = $1 FOR UPDATE',
        [record.tcgplayerId],
      );
      const existing = rowToMapping(currentRes.rows[0]!);
      const { next, changedFields, result } = applyCatalogSeedToRecord(existing, record);

      if (Object.keys(changedFields).length > 0) {
        await client.query(
          `UPDATE product_mappings
           SET category_id = $2,
               set_name = $3,
               is_sealed = $4,
               product_type = $5,
               upc = $6,
               alt_upcs = $7::text[],
               upc_zero_hits = $8,
               manapool_id = $9,
               catalog_source = $10,
               match_source = $11,
               updated_at = NOW()
           WHERE tcgplayer_id = $1`,
          [
            record.tcgplayerId,
            next.categoryId,
            next.setName,
            next.isSealed,
            next.productType,
            next.upc,
            next.altUpcs,
            next.upcZeroHits,
            next.manapoolId,
            next.catalogSource,
            next.matchSource,
          ],
        );

        await client.query(
          `INSERT INTO mapping_audit_log (tcgplayer_id, action, changed_fields, previous_values)
           VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
          [record.tcgplayerId, 'catalog_seed', JSON.stringify(changedFields), JSON.stringify(null)],
        );
      }

      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async recordUpcZeroHit(tcgplayerId: number): Promise<ProductMapping | null> {
    const res = await this.pool.query<MappingRow>(
      `UPDATE product_mappings
       SET upc_zero_hits = upc_zero_hits + 1,
           updated_at = NOW()
       WHERE tcgplayer_id = $1
       RETURNING *`,
      [tcgplayerId],
    );
    return res.rows[0] ? rowToMapping(res.rows[0]) : null;
  }

  async resetUpcZeroHits(tcgplayerId: number): Promise<void> {
    await this.pool.query(
      `UPDATE product_mappings
       SET upc_zero_hits = 0,
           updated_at = NOW()
       WHERE tcgplayer_id = $1 AND upc_zero_hits > 0`,
      [tcgplayerId],
    );
  }

  async quarantineBadUpc(
    tcgplayerId: number,
    badUpc: string,
    reason: string,
  ): Promise<ProductMapping | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const currentRes = await client.query<MappingRow>(
        'SELECT * FROM product_mappings WHERE tcgplayer_id = $1 FOR UPDATE',
        [tcgplayerId],
      );
      if (!currentRes.rows[0]) {
        await client.query('COMMIT');
        return null;
      }

      const existing = rowToMapping(currentRes.rows[0]);
      if (existing.verifiedFields.includes('upc')) {
        await client.query('COMMIT');
        return existing;
      }

      const next = cloneMapping(existing);
      dedupePush(next.quarantinedUpcs, badUpc);
      if (next.upc === badUpc) {
        next.upc = null;
      }
      next.altUpcs = next.altUpcs.filter((u) => u !== badUpc);
      next.upcZeroHits = 0;
      next.lastHealReason = reason;
      next.matchSource = recomputeMatchSource(next);

      const savedRes = await client.query<MappingRow>(
        `UPDATE product_mappings
         SET upc = $2,
             alt_upcs = $3::text[],
             quarantined_upcs = $4::text[],
             upc_zero_hits = 0,
             last_healed_at = NOW(),
             last_heal_reason = $5,
             match_source = $6,
             updated_at = NOW()
         WHERE tcgplayer_id = $1
         RETURNING *`,
        [
          tcgplayerId,
          next.upc,
          next.altUpcs,
          next.quarantinedUpcs,
          reason,
          next.matchSource,
        ],
      );

      await client.query(
        `INSERT INTO mapping_audit_log (tcgplayer_id, action, changed_fields, previous_values)
         VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
        [
          tcgplayerId,
          'self_heal',
          JSON.stringify({ quarantined_upc: badUpc, reason }),
          JSON.stringify({ upc: existing.upc }),
        ],
      );

      await client.query('COMMIT');
      return rowToMapping(savedRes.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async resetField(
    tcgplayerId: number,
    field: MappingFieldKey,
  ): Promise<ProductMapping | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const currentRes = await client.query<MappingRow>(
        'SELECT * FROM product_mappings WHERE tcgplayer_id = $1 FOR UPDATE',
        [tcgplayerId],
      );
      if (!currentRes.rows[0]) {
        await client.query('COMMIT');
        return null;
      }

      const existing = rowToMapping(currentRes.rows[0]);
      const { next, previousValues } = applyResetField(existing, field);

      const savedRes = await client.query<MappingRow>(
        `UPDATE product_mappings
         SET upc = $2,
             upc_zero_hits = $3,
             asin = $4,
             manapool_id = $5,
             product_type = $6,
             language = $7,
             verified_urls = $8::jsonb,
             verified_fields = $9::text[],
             match_source = $10,
             updated_at = NOW()
         WHERE tcgplayer_id = $1
         RETURNING *`,
        [
          tcgplayerId,
          next.upc,
          next.upcZeroHits,
          next.asin,
          next.manapoolId,
          next.productType,
          next.language,
          JSON.stringify(next.verifiedUrls),
          next.verifiedFields,
          next.matchSource,
        ],
      );

      await client.query(
        `INSERT INTO mapping_audit_log (tcgplayer_id, action, changed_fields, previous_values)
         VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
        [
          tcgplayerId,
          'reset_field',
          JSON.stringify({ reset: field }),
          JSON.stringify(previousValues),
        ],
      );

      await client.query('COMMIT');
      return rowToMapping(savedRes.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
