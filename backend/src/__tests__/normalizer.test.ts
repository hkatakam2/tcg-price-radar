import { describe, expect, it } from 'vitest';
import { buildMockEbayResponse } from '../ebay/fixture.js';
import { normalizeEbaySearchResponse } from '../ebay/normalizer.js';

describe('normalizeEbaySearchResponse', () => {
  it('excludes non-FIXED_PRICE auctions, handles unknown shipping, and sorts by landed price', () => {
    const raw = buildMockEbayResponse('Modern Horizons 2 Set Booster Box');
    const fetchedAt = '2026-12-27T00:00:00.000Z';

    const offers = normalizeEbaySearchResponse(raw, fetchedAt, 10);

    // Auction item ($0.99) must be excluded.
    expect(offers.some((o) => o.itemPrice === 0.99)).toBe(false);
    expect(offers).toHaveLength(4);

    // Sorted ascending by landed price:
    // 1. 112.99 + 0.00 = 112.99 (Free)
    // 2. 108.50 + 8.95 = 117.45 (Paid)
    // 3. 119.00 + unknown = 119.00 (shippingUnknown: true)
    // 4. 134.99 + 6.00 = 140.99 (Paid)
    expect(offers.map((o) => o.landedPrice)).toEqual([112.99, 117.45, 119.0, 140.99]);

    expect(offers[0]?.shippingPrice).toBe(0);
    expect(offers[0]?.shippingUnknown).toBe(false);

    expect(offers[1]?.shippingPrice).toBe(8.95);
    expect(offers[1]?.shippingUnknown).toBe(false);

    expect(offers[2]?.shippingPrice).toBeNull();
    expect(offers[2]?.shippingUnknown).toBe(true);
  });

  it('prefers known shipping over unknown shipping when tied on landed price', () => {
    const offers = normalizeEbaySearchResponse(
      {
        itemSummaries: [
          {
            itemId: 'unknown',
            title: 'Box Unknown Ship',
            price: { value: '100.00', currency: 'USD' },
            itemWebUrl: 'https://www.ebay.com/itm/1',
            buyingOptions: ['FIXED_PRICE'],
          },
          {
            itemId: 'free',
            title: 'Box Free Ship',
            price: { value: '100.00', currency: 'USD' },
            shippingOptions: [{ shippingCostType: 'FREE' }],
            itemWebUrl: 'https://www.ebay.com/itm/2',
            buyingOptions: ['FIXED_PRICE'],
          },
        ],
      },
      '2026-12-27T00:00:00.000Z',
      10,
    );

    expect(offers.map((o) => o.itemId)).toEqual(['free', 'unknown']);
    expect(offers[0]?.shippingPrice).toBe(0);
    expect(offers[0]?.shippingUnknown).toBe(false);
    expect(offers[1]?.shippingPrice).toBeNull();
    expect(offers[1]?.shippingUnknown).toBe(true);
  });

  it('respects the requested limit', () => {
    const raw = buildMockEbayResponse('Test Box');
    const offers = normalizeEbaySearchResponse(raw, '2026-12-27T00:00:00.000Z', 2);
    expect(offers).toHaveLength(2);
  });
});
