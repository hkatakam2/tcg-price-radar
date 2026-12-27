import { isTimeoutError } from '../ebay/auth.js';
import type { Offer, StockStatus } from '../types.js';
import {
  SourceAdapterError,
  type AdapterFetchResult,
  type AdapterLookupContext,
  type PriceSourceAdapter,
} from './types.js';

export interface ManaPoolProduct {
  url?: string;
  product_type?: string;
  product_id?: string;
  set_code?: string;
  name?: string;
  tcgplayer_product_id?: number;
  language_id?: string;
  low_price?: number | null;
  price_cents?: number | null;
  price_cents_nm?: number | null;
  price_market?: number | null;
  available_quantity?: number | null;
}

export interface ManaPoolResponse {
  meta?: {
    as_of?: string;
  };
  data?: ManaPoolProduct[];
}

export interface ManaPoolAdapterOptions {
  baseUrl: string;
  timeoutMs: number;
  email?: string;
  accessToken?: string;
  fetchImpl?: typeof fetch;
}

const MTG_CATEGORY_ID = 1;
const NON_MTG_TITLE_RE =
  /\b(?:pokemon|pok[eé]mon|one\s+piece|yu-?gi-?oh|lorcana|digimon|flesh\s+and\s+blood|star\s+wars\s+unlimited)\b/i;

function resolveStockStatus(availableQty: number | null | undefined): {
  stockStatus: StockStatus;
  inStock: boolean;
} {
  if (typeof availableQty === 'number' && Number.isFinite(availableQty)) {
    if (availableQty > 0) {
      return { stockStatus: 'in_stock', inStock: true };
    }
    return { stockStatus: 'out_of_stock', inStock: false };
  }
  return { stockStatus: 'unknown', inStock: true };
}

function normalizeManaPoolProduct(
  item: ManaPoolProduct,
  isSealed: boolean | undefined,
  fetchedAt: string,
): Offer | null {
  const rawCents =
    isSealed === false
      ? (item.low_price ?? item.price_cents_nm ?? item.price_cents)
      : item.low_price;

  if (typeof rawCents !== 'number' || !Number.isFinite(rawCents) || rawCents <= 0) {
    return null;
  }

  const itemPrice = Math.round(rawCents) / 100;
  const { stockStatus, inStock } = resolveStockStatus(item.available_quantity);
  const title = item.name?.trim() || 'Mana Pool MTG Product';
  const url = item.url?.trim() || 'https://manapool.com/browse_sealed';

  return {
    source: 'manapool',
    sourceLabel: 'Mana Pool',
    merchantName: 'Mana Pool',
    sourceGroup: 'marketplace',
    stockStatus,
    itemId: item.product_id ?? String(item.tcgplayer_product_id ?? url),
    title,
    itemPrice,
    shippingPrice: null,
    shippingUnknown: true,
    landedPrice: itemPrice,
    currency: 'USD',
    inStock,
    condition: isSealed === false ? 'Near Mint' : 'Factory Sealed',
    url,
    matchConfidence: 'catalog',
    fetchedAt,
    isOutlier: false,
    outlierReason: null,
    filterStatus: 'accepted',
    excludeReason: null,
  };
}

export function createManaPoolAdapter(options: ManaPoolAdapterOptions): PriceSourceAdapter {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    id: 'manapool',
    label: 'Mana Pool',
    tier: 1,
    timeoutMs: options.timeoutMs,

    shouldSkip(ctx: AdapterLookupContext): string | null {
      if (ctx.categoryId !== null && ctx.categoryId !== MTG_CATEGORY_ID) {
        return 'N/A for category (MTG only)';
      }
      if (ctx.categoryId === null && NON_MTG_TITLE_RE.test(ctx.title)) {
        return 'N/A for category (MTG only)';
      }
      return null;
    },

    async fetchOffers(
      ctx: AdapterLookupContext,
      externalSignal: AbortSignal,
    ): Promise<AdapterFetchResult> {
      const endpoint = ctx.isSealed === false ? '/products/singles' : '/products/sealed';
      const url = `${baseUrl}${endpoint}?tcgplayer_ids=${encodeURIComponent(String(ctx.productId))}`;

      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (options.email && options.accessToken) {
        headers['X-ManaPool-Email'] = options.email;
        headers['X-ManaPool-Access-Token'] = options.accessToken;
      }

      const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
      const combinedSignal = AbortSignal.any([timeoutSignal, externalSignal]);

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers,
          signal: combinedSignal,
        });
      } catch (error) {
        if (externalSignal.aborted) {
          throw error;
        }
        if (isTimeoutError(error) || timeoutSignal.aborted) {
          throw new SourceAdapterError('TIMEOUT', 'Timed out waiting for Mana Pool API.', {
            timedOut: true,
            retryable: true,
          });
        }
        throw new SourceAdapterError('UPSTREAM_ERROR', 'Network error contacting Mana Pool API.', {
          retryable: true,
        });
      }

      if (response.status === 429) {
        throw new SourceAdapterError(
          'RATE_LIMITED',
          'Mana Pool API rate limit exceeded. Please try again shortly.',
          { retryable: true },
        );
      }

      if (!response.ok) {
        throw new SourceAdapterError(
          'UPSTREAM_ERROR',
          `Mana Pool API request failed (HTTP ${response.status}).`,
          { retryable: response.status >= 500 },
        );
      }

      const payload = (await response.json()) as ManaPoolResponse;
      const fetchedAt = payload.meta?.as_of || new Date().toISOString();
      const offers: Offer[] = [];
      let discoveredManapoolId: string | null = null;
      const mappedManapoolId = ctx.mapping?.manapoolId?.trim() || null;
      const manapoolVerified =
        ctx.mapping?.verifiedFields?.includes('manapool_id') === true;

      for (const item of payload.data ?? []) {
        const normalized = normalizeManaPoolProduct(item, ctx.isSealed, fetchedAt);
        if (normalized) {
          if (item.product_id && (!discoveredManapoolId || item.tcgplayer_product_id === ctx.productId)) {
            discoveredManapoolId = item.product_id;
          }
          if (mappedManapoolId && item.product_id === mappedManapoolId && manapoolVerified) {
            normalized.matchConfidence = 'verified';
          }
          offers.push(normalized);
        }
      }

      return {
        offers,
        fetchedAt,
        env: 'production',
        enrichment: discoveredManapoolId ? { manapoolId: discoveredManapoolId } : undefined,
      };
    },
  };
}
