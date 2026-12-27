import { describe, expect, it } from 'vitest';
import { buildMockEbayResponse } from '../ebay/fixture.js';
import { normalizeEbaySearchResponse } from '../ebay/normalizer.js';

describe('normalizeEbaySearchResponse', () => {
  it('excludes non-FIXED_PRICE auctions, handles unknown shipping, and sorts by landed price', () => {
    const raw = buildMockEbayResponse('Modern Horizons 2 Set Booster Box');
    const fetchedAt = '2026-12-27T00:00:00.000Z';

    const offers = normalizeEbaySearchResponse(raw, fetchedAt, 20);

    // Auction item ($0.99) must be excluded.
    expect(offers.some((o) => o.itemPrice === 0.99)).toBe(false);
    expect(offers).toHaveLength(8);

    // Sorted ascending by landed price across all FIXED_PRICE items in fixture:
    expect(offers.map((o) => o.landedPrice)).toEqual([
      6.74, // single booster pack (excluded later by guardrails)
      9.99, // empty display box (excluded later by guardrails)
      45.0, // suspiciously cheap sealed offer (outlier when market >= 113)
      89.99, // japanese box (excluded later for EN queries)
      112.99, // valid free ship
      117.45, // valid paid ship
      119.0, // valid unknown ship
      680.0, // sealed case of 6 (excluded later by guardrails)
    ]);

    const freeOffer = offers.find((o) => o.itemId === 'v1|990000000002|0');
    expect(freeOffer?.shippingPrice).toBe(0);
    expect(freeOffer?.shippingUnknown).toBe(false);
    expect(freeOffer?.filterStatus).toBe('accepted');
    expect(freeOffer?.isOutlier).toBe(false);

    const paidOffer = offers.find((o) => o.itemId === 'v1|990000000003|0');
    expect(paidOffer?.shippingPrice).toBe(8.95);
    expect(paidOffer?.shippingUnknown).toBe(false);

    const unknownOffer = offers.find((o) => o.itemId === 'v1|990000000004|0');
    expect(unknownOffer?.shippingPrice).toBeNull();
    expect(unknownOffer?.shippingUnknown).toBe(true);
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
