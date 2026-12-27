import type { EbaySearchResponse } from './normalizer.js';

function stripNegativeTokens(query: string): string {
  return query
    .replace(/\s+-"[^"]*"/g, '')
    .replace(/\s+-[^\s]+/g, '')
    .trim();
}

/**
 * Raw eBay Browse API JSON fixture used only when EBAY_MODE=mock.
 * Feeds directly through normalizeEbaySearchResponse() and applyGuardrails()
 * so all filtering, shipping handling, outlier flagging, and sorting run the real code path.
 */
export function buildMockEbayResponse(query: string): EbaySearchResponse {
  const safeTitle = stripNegativeTokens(query) || 'Trading Card Game Sealed Product';
  const encodedQuery = encodeURIComponent(safeTitle);
  const isJapaneseQuery = /\b(?:japanese|jpn|jp)\b/i.test(safeTitle);

  return {
    total: 9,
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
        title: `${safeTitle} - Suspicious Deal Factory Sealed New`,
        price: { value: '45.00', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FREE', shippingCost: { value: '0.00', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}&LH_BIN=1&_sop=12`,
        buyingOptions: ['FIXED_PRICE'],
      },
      {
        itemId: 'v1|990000000006|0',
        title: `${safeTitle} - Single Booster Pack New Sealed`,
        price: { value: '5.49', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FIXED', shippingCost: { value: '1.25', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}+pack`,
        buyingOptions: ['FIXED_PRICE'],
      },
      {
        itemId: 'v1|990000000007|0',
        title: `${safeTitle} - Empty Display Box Only No Packs`,
        price: { value: '9.99', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FREE', shippingCost: { value: '0.00', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}+empty`,
        buyingOptions: ['FIXED_PRICE'],
      },
      {
        itemId: 'v1|990000000008|0',
        title: isJapaneseQuery
          ? `${safeTitle} Sealed New`
          : `${safeTitle} Japanese JP Version Sealed New`,
        price: { value: '89.99', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FREE', shippingCost: { value: '0.00', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}+japanese`,
        buyingOptions: ['FIXED_PRICE'],
      },
      {
        itemId: 'v1|990000000009|0',
        title: `${safeTitle} - Sealed Case of 6 Boxes New`,
        price: { value: '680.00', currency: 'USD' },
        shippingOptions: [{ shippingCostType: 'FREE', shippingCost: { value: '0.00', currency: 'USD' } }],
        condition: 'New',
        itemWebUrl: `https://www.ebay.com/sch/i.html?_nkw=${encodedQuery}+case`,
        buyingOptions: ['FIXED_PRICE'],
      },
    ],
  };
}
