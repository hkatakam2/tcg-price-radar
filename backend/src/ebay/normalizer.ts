import type { Offer } from '../types.js';

export interface EbayMoney {
  value?: string;
  currency?: string;
}

export interface EbayShippingOption {
  shippingCostType?: string;
  shippingCost?: EbayMoney;
}

export interface EbayItemSummary {
  itemId?: string;
  title?: string;
  price?: EbayMoney;
  shippingOptions?: EbayShippingOption[];
  condition?: string;
  itemWebUrl?: string;
  buyingOptions?: string[];
  gtin?: string;
}

export interface EbaySearchResponse {
  total?: number;
  itemSummaries?: EbayItemSummary[];
}

function parseAmount(money: EbayMoney | undefined): number | null {
  if (!money?.value) return null;
  const parsed = Number.parseFloat(money.value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100) / 100;
}

function extractShipping(shippingOptions: EbayShippingOption[] | undefined): {
  shippingPrice: number | null;
  shippingUnknown: boolean;
} {
  if (!shippingOptions || shippingOptions.length === 0) {
    return { shippingPrice: null, shippingUnknown: true };
  }

  let best: number | null = null;

  for (const option of shippingOptions) {
    const cost = parseAmount(option.shippingCost);
    if (cost !== null) {
      best = best === null ? cost : Math.min(best, cost);
      continue;
    }

    if (option.shippingCostType?.toUpperCase() === 'FREE') {
      best = 0;
    }
  }

  if (best === null) {
    return { shippingPrice: null, shippingUnknown: true };
  }

  return { shippingPrice: best, shippingUnknown: false };
}

export function normalizeEbaySearchResponse(
  raw: EbaySearchResponse,
  fetchedAt: string,
  limit: number,
  defaultMatchConfidence: Offer['matchConfidence'] = 'title',
): Offer[] {
  const summaries = raw.itemSummaries ?? [];
  const offers: Offer[] = [];

  for (const item of summaries) {
    // Strictly enforce Buy It Now (FIXED_PRICE) so auctions never pollute results.
    if (!item.buyingOptions?.includes('FIXED_PRICE')) {
      continue;
    }

    const itemPrice = parseAmount(item.price);
    if (itemPrice === null || !item.title || !item.itemWebUrl) {
      continue;
    }

    const { shippingPrice, shippingUnknown } = extractShipping(item.shippingOptions);
    const landedPrice = Math.round((itemPrice + (shippingPrice ?? 0)) * 100) / 100;

    offers.push({
      source: 'ebay_bin',
      sourceLabel: 'eBay BIN',
      merchantName: 'eBay',
      sourceGroup: 'marketplace',
      stockStatus: 'in_stock',
      itemId: item.itemId ?? item.itemWebUrl,
      title: item.title.trim(),
      itemPrice,
      shippingPrice,
      shippingUnknown,
      landedPrice,
      currency: item.price?.currency || 'USD',
      inStock: true,
      condition: item.condition || 'New',
      url: item.itemWebUrl,
      matchConfidence: defaultMatchConfidence,
      fetchedAt,
      isOutlier: false,
      outlierReason: null,
      filterStatus: 'accepted',
      excludeReason: null,
    });
  }

  offers.sort((a, b) => {
    if (a.landedPrice !== b.landedPrice) {
      return a.landedPrice - b.landedPrice;
    }
    // Prefer offers with known shipping over unknown shipping when tied on price.
    if (a.shippingUnknown !== b.shippingUnknown) {
      return a.shippingUnknown ? 1 : -1;
    }
    return a.itemPrice - b.itemPrice;
  });

  return offers.slice(0, Math.max(0, limit));
}
