import type { EbayBrowseClient } from '../ebay/client.js';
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
      const result = await options.client.searchBuyItNow(ctx.effectiveQuery, fetchLimit, signal);

      return {
        offers: result.offers,
        fetchedAt: result.fetchedAt,
        env: result.source.env,
      };
    },
  };
}
