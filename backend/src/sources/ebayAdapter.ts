import type { EbayBrowseClient } from '../ebay/client.js';
import { urlsMatch } from '../mappings/enrichment.js';
import type { AdapterFetchResult, AdapterLookupContext, PriceSourceAdapter } from './types.js';

export interface EbaySourceAdapterOptions {
  client: EbayBrowseClient;
  timeoutMs: number;
}

export function createEbaySourceAdapter(options: EbaySourceAdapterOptions): PriceSourceAdapter {
  return {
    id: 'ebay_bin',
    label: 'eBay BIN',
    tier: 1,
    timeoutMs: options.timeoutMs,

    async fetchOffers(ctx: AdapterLookupContext, signal: AbortSignal): Promise<AdapterFetchResult> {
      // Over-fetch so post-fetch exclusions don't starve accepted results.
      const fetchLimit = Math.min(Math.max(ctx.limit * 3, 30), 50);
      const upc = ctx.mapping?.upc?.trim() || undefined;

      let result = upc
        ? await options.client.searchBuyItNow(ctx.effectiveQuery, fetchLimit, signal, { gtin: upc })
        : await options.client.searchBuyItNow(ctx.effectiveQuery, fetchLimit, signal);

      let usedUpcFallback = false;
      if (upc && result.offers.length === 0) {
        usedUpcFallback = true;
        result = await options.client.searchBuyItNow(ctx.effectiveQuery, fetchLimit, signal);
      }

      const verifiedEbayUrl = ctx.mapping?.verifiedUrls?.ebay;
      const offers = verifiedEbayUrl
        ? result.offers.map((offer) =>
            urlsMatch(offer.url, verifiedEbayUrl)
              ? { ...offer, matchConfidence: 'verified' as const }
              : offer,
          )
        : result.offers;

      const candidateUpcs =
        result.discoveredGtins && result.discoveredGtins.length > 0
          ? result.discoveredGtins
          : result.discoveredGtin
            ? [result.discoveredGtin]
            : [];

      return {
        offers,
        fetchedAt: result.fetchedAt,
        env: result.source.env,
        candidateUpcs: candidateUpcs.length > 0 ? candidateUpcs : undefined,
        usedUpcFallback,
      };
    },
  };
}
