import { describe, expect, it, vi } from 'vitest';
import {
  canonicalizeMerchantName,
  classifySourceGroup,
  createGoogleShoppingAdapter,
  normalizeGoogleShoppingItems,
  SerpApiShoppingClient,
} from '../sources/googleShoppingAdapter.js';
import type { AdapterLookupContext } from '../sources/types.js';

function makeContext(overrides: Partial<AdapterLookupContext> = {}): AdapterLookupContext {
  return {
    productId: 238746,
    title: 'Modern Horizons 2 Set Booster Box',
    categoryId: 1,
    isSealed: true,
    includeGoogleShopping: true,
    limit: 10,
    productType: 'set_booster_box',
    language: 'en',
    effectiveQuery: 'Modern Horizons 2 Set Booster Box',
    negativeKeywords: [],
    tcgMarketPrice: 450,
    ...overrides,
  };
}

describe('Google Shopping (SerpApi) adapter', () => {
  it('skips without calling SerpApi when includeGoogleShopping toggle is OFF', () => {
    const search = vi.fn();
    const adapter = createGoogleShoppingAdapter({
      apiKey: 'secret-key',
      timeoutMs: 5000,
      resultLimit: 10,
      client: { search },
    });

    expect(adapter.shouldSkip?.(makeContext({ includeGoogleShopping: false }))).toBe(
      'Paused (toggle SerpApi ON to search)',
    );
    expect(search).not.toHaveBeenCalled();
  });

  it('skips when SERPAPI_API_KEY is missing', () => {
    const adapter = createGoogleShoppingAdapter({
      apiKey: '',
      timeoutMs: 5000,
      resultLimit: 10,
      client: { search: vi.fn() },
    });

    expect(adapter.shouldSkip?.(makeContext({ includeGoogleShopping: true }))).toBe(
      'SERPAPI_API_KEY not configured',
    );
  });

  it('canonicalizes merchant names and classifies sourceGroup', () => {
    expect(canonicalizeMerchantName('Walmart.com')).toBe('Walmart');
    expect(canonicalizeMerchantName('Amazon.com')).toBe('Amazon');
    expect(canonicalizeMerchantName('BestBuy.com')).toBe('Best Buy');
    expect(canonicalizeMerchantName('GameNerdz.com')).toBe('GameNerdz');

    expect(classifySourceGroup('Walmart')).toBe('big_box');
    expect(classifySourceGroup('Target')).toBe('big_box');
    expect(classifySourceGroup('Best Buy')).toBe('big_box');
    expect(classifySourceGroup('Mercari')).toBe('marketplace');
    expect(classifySourceGroup('GameNerdz')).toBe('lgs');
  });

  it('normalizes shipping, stock status, condition, and deduplicates eBay/TCGplayer', () => {
    const offers = normalizeGoogleShoppingItems(
      [
        {
          product_id: 'w1',
          title: 'Modern Horizons 2 Set Booster Box',
          source: 'Walmart.com',
          extracted_price: 445.99,
          delivery: 'Free delivery',
          link: 'https://www.walmart.com/ip/1',
        },
        {
          product_id: 't1',
          title: 'Modern Horizons 2 Set Booster Box',
          source: 'Target',
          price: '$399.99',
          tag: 'Out of stock',
          delivery: '+$5.99 shipping',
          link: 'https://www.target.com/p/1',
        },
        {
          product_id: 'lgs1',
          title: 'Modern Horizons 2 Set Booster Box',
          source: 'GameNerdz',
          extracted_price: 439.97,
          link: 'https://www.gamenerdz.com/mh2',
        },
        {
          product_id: 'dup1',
          title: 'Modern Horizons 2 Set Booster Box',
          source: 'eBay',
          extracted_price: 420.0,
          link: 'https://www.ebay.com/itm/1',
        },
        {
          product_id: 'dup2',
          title: 'Modern Horizons 2 Set Booster Box',
          source: 'TCGplayer',
          extracted_price: 450.0,
          link: 'https://www.tcgplayer.com/product/238746',
        },
      ],
      '2026-12-27T17:00:00.000Z',
    );

    expect(offers).toHaveLength(3);
    expect(offers[0]).toMatchObject({
      merchantName: 'Walmart',
      sourceGroup: 'big_box',
      stockStatus: 'in_stock',
      inStock: true,
      shippingPrice: 0,
      shippingUnknown: false,
      landedPrice: 445.99,
    });
    expect(offers[1]).toMatchObject({
      merchantName: 'Target',
      sourceGroup: 'big_box',
      stockStatus: 'out_of_stock',
      inStock: false,
      shippingPrice: 5.99,
      landedPrice: 405.98,
    });
    expect(offers[2]).toMatchObject({
      merchantName: 'GameNerdz',
      sourceGroup: 'lgs',
      stockStatus: 'unknown',
      inStock: true,
      shippingUnknown: true,
    });
  });

  it('maps SerpApi 401 and 429 responses to typed SourceAdapterError', async () => {
    const client401 = new SerpApiShoppingClient({
      apiKey: 'bad',
      baseUrl: 'https://serpapi.com',
      timeoutMs: 3000,
      fetchImpl: async () => new Response('unauthorized', { status: 401 }),
    });
    await expect(
      client401.search('test', 10, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'AUTH_FAILED' });

    const client429 = new SerpApiShoppingClient({
      apiKey: 'key',
      baseUrl: 'https://serpapi.com',
      timeoutMs: 3000,
      fetchImpl: async () => new Response('quota reached', { status: 429 }),
    });
    await expect(
      client429.search('test', 10, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});
