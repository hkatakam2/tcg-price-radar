import type { EbaySearchResponse } from './normalizer.js';

/**
 * Raw eBay Browse API JSON fixture used only when EBAY_MODE=mock.
 * Feeds directly through normalizeEbaySearchResponse() so all filtering,
 * shipping handling, and sorting run the real code path.
 */
export function buildMockEbayResponse(query: string): EbaySearchResponse {
  const safeTitle = query.trim() || 'Trading Card Game Sealed Product';
  const encodedQuery = encodeURIComponent(safeTitle);

  return {
    total: 5,
    itemSummaries: [
      {
        itemId: 'v1|990000000001|0',
        title: `${safeTitle} - AUCTION STARTING BID (Should be filtered out)`,
        price: { value: '0.99', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FIXED', shippingCost: { value: '4.99', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}`,
        buyingOptions: ['AUCTION'],
      },
      {
        itemId: 'v1|990000000002|0',
        title: `${safeTitle} Factory Sealed New - Fast Shipping`,
        price: { value: '112.99', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FREE', shippingCost: { value: '0.00', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}&LH_BIN=1`,
        buyingOptions: ['FIXED_PRICE'],
      },
      {
        itemId: 'v1|990000000003|0',
        title: `${safeTitle} Brand New Sealed Box`,
        price: { value: '108.50', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FIXED', shippingCost: { value: '8.95', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}&LH_BIN=1&rt=nc`,
        buyingOptions: ['FIXED_PRICE', 'BEST_OFFER'],
      },
      {
        itemId: 'v1|990000000004|0',
        title: `${safeTitle} New (Shipping Calculated / Unknown)`,
        price: { value: '119.00', currency: 'USD' },
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}&LH_BIN=1&_sop=15`,
        buyingOptions: ['FIXED_PRICE'],
      },
      {
        itemId: 'v1|990000000005|0',
        title: `${safeTitle} Sealed - Collector Ready`,
        price: { value: '134.99', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FIXED', shippingCost: { value: '6.00', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}&LH_BIN=1&_sop=12`,
        buyingOptions: ['FIXED_PRICE'],
      },
    ],
  };
}
