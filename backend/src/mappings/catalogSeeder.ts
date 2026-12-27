import { classifyProduct } from '../guardrails/classifier.js';
import { normalizeValidGtin } from './enrichment.js';
import type { ProductMappingRepository } from './repository.js';
import type { CatalogSeedRecord, CatalogSeedSummary } from './types.js';

export interface TcgcsvGroup {
  groupId: number;
  name: string;
  abbreviation?: string;
  categoryId: number;
  publishedOn?: string;
}

export interface TcgcsvExtendedDataItem {
  name?: string;
  displayName?: string;
  value?: string;
}

export interface TcgcsvProduct {
  productId: number;
  name: string;
  cleanName?: string;
  categoryId: number;
  groupId: number;
  extendedData?: TcgcsvExtendedDataItem[];
}

interface ManaPoolSealedItem {
  product_id?: string;
  tcgplayer_product_id?: number;
}

export interface CatalogSeedOptions {
  categories: number[];
  groupIds?: number[];
  limitGroups?: number;
  includeManaPool?: boolean;
  manapoolBaseUrl?: string;
  tcgcsvBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

const DEFAULT_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'tcg-price-radar/1.0',
};

function isSealedCandidate(product: TcgcsvProduct, upc: string | null): {
  isSealed: boolean;
  productType: ReturnType<typeof classifyProduct>['productType'];
  language: ReturnType<typeof classifyProduct>['language'];
} {
  const classified = classifyProduct(product.name, undefined);
  const sealedByTitle = classified.productType !== 'unknown';
  const isSealed = Boolean(upc) || sealedByTitle;
  return {
    isSealed,
    productType: classified.productType,
    language: classified.language,
  };
}

function extractUpcsFromExtendedData(items: TcgcsvExtendedDataItem[] | undefined): string[] {
  if (!Array.isArray(items)) return [];
  const valid: string[] = [];
  for (const entry of items) {
    const label = `${entry.name ?? ''} ${entry.displayName ?? ''}`.trim();
    if (!/\b(?:upc|gtin|ean)\b/i.test(label)) continue;
    const raw = entry.value?.trim();
    if (!raw) continue;
    for (const part of raw.split(/[,;/\s]+/)) {
      const normalized = normalizeValidGtin(part);
      if (normalized && !valid.includes(normalized)) {
        valid.push(normalized);
      }
    }
  }
  return valid;
}

export async function fetchTcgcsvGroups(
  categoryId: number,
  options: { baseUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<TcgcsvGroup[]> {
  const baseUrl = (options.baseUrl ?? 'https://tcgcsv.com').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(`${baseUrl}/tcgplayer/${categoryId}/groups`, {
    headers: DEFAULT_HEADERS,
  });
  if (!res.ok) {
    throw new Error(`TCGcsv groups request failed for category ${categoryId} (HTTP ${res.status}).`);
  }
  const body = (await res.json()) as { results?: TcgcsvGroup[] };
  return Array.isArray(body.results) ? body.results : [];
}

export async function fetchTcgcsvSealedProducts(
  categoryId: number,
  groupId: number,
  groupName: string | null,
  options: { baseUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<{ scanned: number; records: CatalogSeedRecord[] }> {
  const baseUrl = (options.baseUrl ?? 'https://tcgcsv.com').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(`${baseUrl}/tcgplayer/${categoryId}/${groupId}/products`, {
    headers: DEFAULT_HEADERS,
  });
  if (!res.ok) {
    throw new Error(
      `TCGcsv products request failed for category ${categoryId}, group ${groupId} (HTTP ${res.status}).`,
    );
  }
  const body = (await res.json()) as { results?: TcgcsvProduct[] };
  const products = Array.isArray(body.results) ? body.results : [];
  const records: CatalogSeedRecord[] = [];

  for (const product of products) {
    const upcs = extractUpcsFromExtendedData(product.extendedData);
    const primaryUpc = upcs[0] ?? null;
    const altUpcs = upcs.slice(1);
    const classified = isSealedCandidate(product, primaryUpc);
    if (!classified.isSealed) continue;

    records.push({
      tcgplayerId: product.productId,
      title: product.name.trim(),
      categoryId: product.categoryId ?? categoryId,
      setName: groupName,
      productType: classified.productType,
      isSealed: true,
      language: classified.language,
      upc: primaryUpc,
      altUpcs,
      catalogSource: 'tcgcsv',
    });
  }

  return { scanned: products.length, records };
}

/**
 * Fetches Mana Pool sealed product IDs in batches using repeated `tcgplayer_ids` query params.
 */
export async function fetchManaPoolSealedMap(
  tcgplayerIds: number[],
  baseUrl = 'https://manapool.com/api/v1',
  fetchImpl: typeof fetch = fetch,
): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (tcgplayerIds.length === 0) return map;

  const cleanBase = baseUrl.replace(/\/+$/, '');
  const batchSize = 40;

  for (let i = 0; i < tcgplayerIds.length; i += batchSize) {
    const batch = tcgplayerIds.slice(i, i + batchSize);
    const params = new URLSearchParams();
    for (const id of batch) {
      params.append('tcgplayer_ids', String(id));
    }
    const res = await fetchImpl(`${cleanBase}/products/sealed?${params.toString()}`, {
      headers: DEFAULT_HEADERS,
    });
    if (!res.ok) {
      throw new Error(`Mana Pool sealed catalog request failed (HTTP ${res.status}).`);
    }
    const body = (await res.json()) as { data?: ManaPoolSealedItem[] };
    for (const item of body.data ?? []) {
      if (typeof item.tcgplayer_product_id === 'number' && item.product_id) {
        map.set(item.tcgplayer_product_id, item.product_id);
      }
    }
  }

  return map;
}

export async function runCatalogSeed(
  repo: ProductMappingRepository,
  options: CatalogSeedOptions,
): Promise<CatalogSeedSummary> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const tcgcsvBaseUrl = options.tcgcsvBaseUrl ?? 'https://tcgcsv.com';
  const summary: CatalogSeedSummary = {
    categories: [...options.categories],
    groupsProcessed: 0,
    productsScanned: 0,
    sealedSeeded: 0,
    upcsAdded: 0,
    altUpcsAdded: 0,
    manapoolLinked: 0,
    skippedUserVerified: 0,
  };

  const groupFilter =
    options.groupIds && options.groupIds.length > 0 ? new Set(options.groupIds) : null;

  for (const categoryId of options.categories) {
    const groups = await fetchTcgcsvGroups(categoryId, { baseUrl: tcgcsvBaseUrl, fetchImpl });
    let selected = groupFilter ? groups.filter((g) => groupFilter.has(g.groupId)) : groups;
    if (!groupFilter) {
      // Seed newest releases first when capped by --limit-groups.
      selected = [...selected].sort((a, b) =>
        (b.publishedOn ?? '').localeCompare(a.publishedOn ?? ''),
      );
    }
    if (options.limitGroups && options.limitGroups > 0) {
      selected = selected.slice(0, options.limitGroups);
    }

    for (const group of selected) {
      summary.groupsProcessed += 1;
      const { scanned, records } = await fetchTcgcsvSealedProducts(
        categoryId,
        group.groupId,
        group.name,
        { baseUrl: tcgcsvBaseUrl, fetchImpl },
      );
      summary.productsScanned += scanned;

      let manaPoolMap = new Map<number, string>();
      if (options.includeManaPool !== false && categoryId === 1 && records.length > 0) {
        try {
          manaPoolMap = await fetchManaPoolSealedMap(
            records.map((r) => r.tcgplayerId),
            options.manapoolBaseUrl,
            fetchImpl,
          );
        } catch (error) {
          console.warn(
            'Warning: could not fetch Mana Pool sealed IDs for group',
            group.groupId,
            error instanceof Error ? error.message : error,
          );
        }
      }

      for (const record of records) {
        const manapoolId = categoryId === 1 ? manaPoolMap.get(record.tcgplayerId) ?? null : null;
        const enrichedRecord: CatalogSeedRecord = {
          ...record,
          manapoolId,
          catalogSource: manapoolId ? 'tcgcsv+manapool' : 'tcgcsv',
        };
        const result = await repo.applyCatalogSeed(enrichedRecord);
        if (result.seeded) summary.sealedSeeded += 1;
        if (result.upcAdded) summary.upcsAdded += 1;
        if (result.altUpcAdded) summary.altUpcsAdded += 1;
        if (result.manapoolAdded) summary.manapoolLinked += 1;
        if (result.skippedUserVerified) summary.skippedUserVerified += 1;
      }
    }
  }

  return summary;
}
