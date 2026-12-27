import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { ProductLanguage, ProductType } from '../types.js';
import type {
  AutoEnrichmentPatch,
  BaselineMappingInput,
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
    verifiedUrls: cloneVerifiedUrls(mapping.verifiedUrls),
    verifiedFields: [...mapping.verifiedFields],
  };
}

function recomputeMatchSource(mapping: ProductMapping): MatchSource {
  if (mapping.verifiedFields.length > 0) return 'user_verified';
  if (mapping.upc) return 'upc_resolved';
  return 'auto';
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
    if (next.upc) verifiedSet.add('upc');
    else verifiedSet.delete('upc');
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
  const changedFields: Record<string, unknown> = {};
  const next = cloneMapping(existing);

  // Never overwrite a user_verified field or an already populated identifier.
  if (enrichment.upc && !verifiedSet.has('upc') && !existing.upc) {
    next.upc = enrichment.upc;
    changedFields.upc = enrichment.upc;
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
    const migrationPath = path.resolve(
      __dirname,
      '../../db/migrations/001_create_product_mappings.sql',
    );
    const sql = await readFile(migrationPath, 'utf8');
    await this.pool.query(sql);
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
             asin = $3,
             manapool_id = $4,
             product_type = $5,
             language = $6,
             verified_urls = $7::jsonb,
             verified_fields = $8::text[],
             match_source = $9,
             updated_at = NOW()
         WHERE tcgplayer_id = $1
         RETURNING *`,
        [
          tcgplayerId,
          next.upc,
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
             asin = $3,
             manapool_id = $4,
             match_source = $5,
             updated_at = NOW()
         WHERE tcgplayer_id = $1
         RETURNING *`,
        [tcgplayerId, next.upc, next.asin, next.manapoolId, next.matchSource],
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
             asin = $3,
             manapool_id = $4,
             product_type = $5,
             language = $6,
             verified_urls = $7::jsonb,
             verified_fields = $8::text[],
             match_source = $9,
             updated_at = NOW()
         WHERE tcgplayer_id = $1
         RETURNING *`,
        [
          tcgplayerId,
          next.upc,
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
