import { isTimeoutError } from '../ebay/auth.js';
import {
  extractAsinFromUrl,
  extractValidGtinFromText,
  urlsMatch,
} from '../mappings/enrichment.js';
import type { Offer, SourceGroup, StockStatus } from '../types.js';
import {
  SourceAdapterError,
  type AdapterFetchResult,
  type AdapterLookupContext,
  type PriceSourceAdapter,
} from './types.js';

export interface GoogleShoppingItem {
  position?: number;
  title?: string;
  source?: string;
  price?: string;
  extracted_price?: number;
  installment?: unknown;
  delivery?: string;
  link?: string;
  product_link?: string;
  product_id?: string;
  second_hand_condition?: string;
  tag?: string;
  snippet?: string;
  availability?: string;
  extensions?: string[];
}

export interface GoogleShoppingClient {
  search(query: string, limit: number, signal: AbortSignal): Promise<GoogleShoppingItem[]>;
}

export interface SerpApiShoppingClientOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export interface GoogleShoppingAdapterOptions {
  apiKey: string;
  client: GoogleShoppingClient;
  timeoutMs: number;
  resultLimit: number;
}

const BIG_BOX_MERCHANTS = new Set([
  'walmart',
  'best buy',
  'target',
  'amazon',
  'gamestop',
  'costco',
  "sam's club",
  'barnes & noble',
  'meijer',
  'fred meyer',
  'kroger',
  "macy's",
  'kohls',
  "kohl's",
]);

const MARKETPLACE_MERCHANTS = new Set([
  'mercari',
  'stockx',
  'whatnot',
  'poshmark',
  'offerup',
  'facebook',
  'facebook marketplace',
]);

const OUT_OF_STOCK_RE = /\b(?:out\s+of\s+stock|sold\s+out|currently\s+unavailable|unavailable)\b/i;
const IN_STOCK_RE =
  /\b(?:in\s+stock|free\s+(?:delivery|shipping)|delivery\s+by|ships?\s+from|pickup\s+today|available\s+online)\b/i;
const FREE_SHIPPING_RE = /\bfree\s+(?:delivery|shipping)\b/i;
const PAID_SHIPPING_RE = /\+?\s*\$\s*(\d+(?:\.\d{1,2})?)\s*(?:shipping|delivery)\b/i;

export function canonicalizeMerchantName(raw: string | undefined): string {
  const cleaned = raw?.trim() ?? '';
  if (!cleaned) return 'Retailer';

  const lower = cleaned.toLowerCase();
  if (lower.includes('walmart')) return 'Walmart';
  if (lower.includes('best buy') || lower === 'bestbuy.com') return 'Best Buy';
  if (lower.includes('target')) return 'Target';
  if (lower.includes('amazon')) return 'Amazon';
  if (lower.includes('gamestop')) return 'GameStop';
  if (lower.includes('barnes') && lower.includes('noble')) return 'Barnes & Noble';
  if (lower.includes('tcgplayer')) return 'TCGplayer';
  if (lower === 'ebay' || lower.startsWith('ebay ')) return 'eBay';

  return cleaned.replace(/\.(?:com|net|org)$/i, '');
}

export function classifySourceGroup(merchantName: string): SourceGroup {
  const lower = merchantName.toLowerCase();
  if (BIG_BOX_MERCHANTS.has(lower)) return 'big_box';
  if (MARKETPLACE_MERCHANTS.has(lower)) return 'marketplace';
  return 'lgs';
}

function shouldDeduplicateMerchant(merchantName: string): boolean {
  const lower = merchantName.toLowerCase();
  return lower === 'tcgplayer' || lower === 'ebay';
}

function parsePrice(item: GoogleShoppingItem): number | null {
  if (item.installment && typeof item.extracted_price !== 'number') {
    return null;
  }
  if (typeof item.extracted_price === 'number' && Number.isFinite(item.extracted_price)) {
    return item.extracted_price > 0 ? Math.round(item.extracted_price * 100) / 100 : null;
  }
  if (!item.price) return null;
  if (/\/mo\b|per\s+month/i.test(item.price)) return null;
  const match = item.price.replace(/,/g, '').match(/\$\s*(\d+(?:\.\d{1,2})?)/);
  if (!match?.[1]) return null;
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : null;
}

function parseShipping(item: GoogleShoppingItem): {
  shippingPrice: number | null;
  shippingUnknown: boolean;
} {
  const textParts = [item.delivery, ...(item.extensions ?? [])].filter(Boolean);
  const combined = textParts.join(' · ');

  if (FREE_SHIPPING_RE.test(combined)) {
    return { shippingPrice: 0, shippingUnknown: false };
  }

  const paidMatch = combined.match(PAID_SHIPPING_RE);
  if (paidMatch?.[1]) {
    const cost = Number.parseFloat(paidMatch[1]);
    if (Number.isFinite(cost) && cost >= 0) {
      return { shippingPrice: Math.round(cost * 100) / 100, shippingUnknown: false };
    }
  }

  return { shippingPrice: null, shippingUnknown: true };
}

function parseStockStatus(item: GoogleShoppingItem): {
  stockStatus: StockStatus;
  inStock: boolean;
} {
  const combined = [
    item.tag,
    item.availability,
    item.delivery,
    item.snippet,
    ...(item.extensions ?? []),
  ]
    .filter(Boolean)
    .join(' ');

  if (OUT_OF_STOCK_RE.test(combined)) {
    return { stockStatus: 'out_of_stock', inStock: false };
  }
  if (IN_STOCK_RE.test(combined)) {
    return { stockStatus: 'in_stock', inStock: true };
  }
  return { stockStatus: 'unknown', inStock: true };
}

export function normalizeGoogleShoppingItems(
  items: GoogleShoppingItem[],
  fetchedAt: string,
): Offer[] {
  const offers: Offer[] = [];

  for (const item of items) {
    const title = item.title?.trim();
    const url = item.link?.trim() || item.product_link?.trim();
    if (!title || !url) continue;

    const merchantName = canonicalizeMerchantName(item.source);
    if (shouldDeduplicateMerchant(merchantName)) {
      continue;
    }

    const itemPrice = parsePrice(item);
    if (itemPrice === null) continue;

    const { shippingPrice, shippingUnknown } = parseShipping(item);
    const landedPrice = Math.round((itemPrice + (shippingPrice ?? 0)) * 100) / 100;
    const { stockStatus, inStock } = parseStockStatus(item);
    const sourceGroup = classifySourceGroup(merchantName);
    const condition = item.second_hand_condition?.trim() || 'New';

    offers.push({
      source: 'google_shopping',
      sourceLabel: merchantName,
      merchantName,
      sourceGroup,
      stockStatus,
      itemId: item.product_id ?? `${merchantName}:${url}`,
      title,
      itemPrice,
      shippingPrice,
      shippingUnknown,
      landedPrice,
      currency: 'USD',
      inStock,
      condition,
      url,
      matchConfidence: 'title',
      fetchedAt,
      isOutlier: false,
      outlierReason: null,
      filterStatus: 'accepted',
      excludeReason: null,
    });
  }

  return offers;
}

export class SerpApiShoppingClient implements GoogleShoppingClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SerpApiShoppingClientOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async search(query: string, limit: number, externalSignal: AbortSignal): Promise<GoogleShoppingItem[]> {
    const params = new URLSearchParams({
      engine: 'google_shopping',
      q: query,
      hl: 'en',
      gl: 'us',
      num: String(Math.min(Math.max(1, limit), 40)),
      api_key: this.apiKey,
    });

    const url = `${this.baseUrl}/search.json?${params.toString()}`;
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const combinedSignal = AbortSignal.any([timeoutSignal, externalSignal]);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: combinedSignal,
      });
    } catch (error) {
      if (externalSignal.aborted) {
        throw error;
      }
      if (isTimeoutError(error) || timeoutSignal.aborted) {
        throw new SourceAdapterError('TIMEOUT', 'Timed out waiting for Google Shopping (SerpApi).', {
          timedOut: true,
          retryable: true,
        });
      }
      throw new SourceAdapterError(
        'UPSTREAM_ERROR',
        'Network error contacting Google Shopping (SerpApi).',
        { retryable: true },
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new SourceAdapterError(
        'AUTH_FAILED',
        'SerpApi rejected the API key (check SERPAPI_API_KEY).',
        { retryable: false },
      );
    }

    if (response.status === 429) {
      throw new SourceAdapterError(
        'RATE_LIMITED',
        'SerpApi rate limit or monthly search quota reached.',
        { retryable: false },
      );
    }

    if (!response.ok) {
      throw new SourceAdapterError(
        'UPSTREAM_ERROR',
        `Google Shopping (SerpApi) request failed (HTTP ${response.status}).`,
        { retryable: response.status >= 500 },
      );
    }

    const body = (await response.json()) as {
      error?: string;
      shopping_results?: GoogleShoppingItem[];
    };

    if (body.error && !Array.isArray(body.shopping_results)) {
      throw new SourceAdapterError('UPSTREAM_ERROR', `SerpApi error: ${body.error}`, {
        retryable: false,
      });
    }

    return Array.isArray(body.shopping_results) ? body.shopping_results : [];
  }
}

export function createGoogleShoppingAdapter(
  options: GoogleShoppingAdapterOptions,
): PriceSourceAdapter {
  return {
    id: 'google_shopping',
    label: 'Google Shopping',
    tier: 2,
    timeoutMs: options.timeoutMs,

    shouldSkip(ctx: AdapterLookupContext): string | null {
      // Respect quota toggle first so zero SerpApi calls are made when OFF.
      if (!ctx.includeGoogleShopping) {
        return 'Paused (toggle SerpApi ON to search)';
      }
      if (!options.apiKey) {
        return 'SERPAPI_API_KEY not configured';
      }
      return null;
    },

    async fetchOffers(ctx: AdapterLookupContext, signal: AbortSignal): Promise<AdapterFetchResult> {
      const fetchedAt = new Date().toISOString();
      const upc = ctx.mapping?.upc?.trim() || undefined;

      let rawItems = upc
        ? await options.client.search(upc, options.resultLimit, signal)
        : await options.client.search(ctx.title, options.resultLimit, signal);
      let usedUpcQuery = Boolean(upc);

      let usedUpcFallback = false;
      if (upc && rawItems.length === 0) {
        usedUpcFallback = true;
        rawItems = await options.client.search(ctx.title, options.resultLimit, signal);
        usedUpcQuery = false;
      }

      const candidateUpcs = rawItems
        .map((item) =>
          extractValidGtinFromText([item.title, item.snippet, ...(item.extensions ?? [])].join(' ')),
        )
        .filter((val): val is string => Boolean(val));

      const verifiedUrls = ctx.mapping?.verifiedUrls;
      const mappedAsin = ctx.mapping?.asin?.trim().toUpperCase() || null;
      const allVerifiedUrls = [
        verifiedUrls?.bestbuy,
        verifiedUrls?.walmart,
        verifiedUrls?.amazon,
        ...(verifiedUrls?.lgs ?? []),
      ].filter((u): u is string => Boolean(u));

      const offers = normalizeGoogleShoppingItems(rawItems, fetchedAt).map((offer) => {
        const matchesVerifiedUrl = allVerifiedUrls.some((target) => urlsMatch(offer.url, target));
        const offerAsin = extractAsinFromUrl(offer.url);
        const matchesAsin = Boolean(mappedAsin && offerAsin && offerAsin === mappedAsin);

        if (matchesVerifiedUrl || matchesAsin) {
          return { ...offer, matchConfidence: 'verified' as const };
        }
        if (usedUpcQuery) {
          return { ...offer, matchConfidence: 'upc' as const };
        }
        return offer;
      });

      return {
        offers,
        fetchedAt,
        env: 'production',
        candidateUpcs: candidateUpcs.length > 0 ? candidateUpcs : undefined,
        usedUpcFallback,
      };
    },
  };
}
