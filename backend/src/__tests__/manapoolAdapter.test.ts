import { describe, expect, it } from 'vitest';
import { createManaPoolAdapter } from '../sources/manapoolAdapter.js';
import type { AdapterLookupContext } from '../sources/types.js';

function makeContext(overrides: Partial<AdapterLookupContext> = {}): AdapterLookupContext {
  return {
    productId: 238746,
    title: 'Modern Horizons 2 Set Booster Box',
    categoryId: 1,
    isSealed: true,
    includeGoogleShopping: false,
    limit: 10,
    productType: 'set_booster_box',
    language: 'en',
    effectiveQuery: 'Modern Horizons 2 Set Booster Box',
    negativeKeywords: [],
    tcgMarketPrice: 450,
    ...overrides,
  };
}

describe('Mana Pool adapter', () => {
  it('skips non-MTG category IDs automatically', () => {
    const adapter = createManaPoolAdapter({
      baseUrl: 'https://manapool.com/api/v1',
      timeoutMs: 3000,
    });

    expect(adapter.shouldSkip?.(makeContext({ categoryId: 3, title: 'Pokemon 151 ETB' }))).toBe(
      'N/A for category (MTG only)',
    );
    expect(adapter.shouldSkip?.(makeContext({ categoryId: 1 }))).toBeNull();
  });

  it('skips obvious non-MTG titles when categoryId is missing', () => {
    const adapter = createManaPoolAdapter({
      baseUrl: 'https://manapool.com/api/v1',
      timeoutMs: 3000,
    });

    expect(
      adapter.shouldSkip?.(
        makeContext({ categoryId: null, title: 'Pokemon Surging Sparks Booster Box' }),
      ),
    ).toBe('N/A for category (MTG only)');
  });

  it('normalizes in-stock and out-of-stock sealed products with catalog confidence', async () => {
    const adapter = createManaPoolAdapter({
      baseUrl: 'https://manapool.com/api/v1',
      timeoutMs: 3000,
      fetchImpl: async (input) => {
        expect(String(input)).toContain('/products/sealed?tcgplayer_ids=238746');
        return new Response(
          JSON.stringify({
            meta: { as_of: '2026-12-27T17:00:00.000Z' },
            data: [
              {
                url: 'https://manapool.com/sealed/mh2/set-booster-box',
                product_id: 'mp-in-stock',
                name: 'Modern Horizons 2 Set Booster Box',
                tcgplayer_product_id: 238746,
                low_price: 42999,
                available_quantity: 5,
              },
              {
                url: 'https://manapool.com/sealed/mh2/set-booster-box-oos',
                product_id: 'mp-oos',
                name: 'Modern Horizons 2 Set Booster Box (Alt)',
                tcgplayer_product_id: 238746,
                low_price: 39900,
                available_quantity: 0,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const result = await adapter.fetchOffers(makeContext(), new AbortController().signal);
    expect(result.offers).toHaveLength(2);

    expect(result.offers[0]).toMatchObject({
      source: 'manapool',
      merchantName: 'Mana Pool',
      sourceGroup: 'marketplace',
      stockStatus: 'in_stock',
      inStock: true,
      itemPrice: 429.99,
      shippingUnknown: true,
      matchConfidence: 'catalog',
    });

    expect(result.offers[1]).toMatchObject({
      stockStatus: 'out_of_stock',
      inStock: false,
      itemPrice: 399,
    });
  });

  it('throws SourceAdapterError on HTTP errors', async () => {
    const adapter = createManaPoolAdapter({
      baseUrl: 'https://manapool.com/api/v1',
      timeoutMs: 3000,
      fetchImpl: async () => new Response('rate limited', { status: 429 }),
    });

    await expect(
      adapter.fetchOffers(makeContext(), new AbortController().signal),
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      timedOut: false,
    });
  });
});
