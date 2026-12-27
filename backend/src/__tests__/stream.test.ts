import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import type { AppConfig } from '../config.js';
import { SourceAdapterError, type PriceSourceAdapter } from '../sources/types.js';
import type { Offer } from '../types.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 3001,
    host: '127.0.0.1',
    nodeEnv: 'test',
    corsOrigin: '*',
    ebayEnv: 'production',
    ebayClientId: 'id',
    ebayClientSecret: 'secret',
    ebayMarketplaceId: 'EBAY_US',
    ebayResultLimit: 10,
    ebayTimeoutMs: 5000,
    manapoolBaseUrl: 'https://manapool.com/api/v1',
    manapoolTimeoutMs: 5000,
    manapoolEmail: '',
    manapoolAccessToken: '',
    googleShoppingProvider: 'serpapi',
    serpapiApiKey: 'key',
    serpapiBaseUrl: 'https://serpapi.com',
    googleShoppingTimeoutMs: 5000,
    googleShoppingResultLimit: 10,
    ...overrides,
  };
}

function makeOffer(overrides: Partial<Offer>): Offer {
  return {
    source: 'ebay_bin',
    sourceLabel: 'eBay BIN',
    merchantName: 'eBay',
    sourceGroup: 'marketplace',
    stockStatus: 'in_stock',
    itemId: 'item-1',
    title: 'Modern Horizons 2 Set Booster Box Sealed',
    itemPrice: 440,
    shippingPrice: 0,
    shippingUnknown: false,
    landedPrice: 440,
    currency: 'USD',
    inStock: true,
    condition: 'New',
    url: 'https://example.com/1',
    matchConfidence: 'title',
    fetchedAt: '2026-12-27T17:00:00.000Z',
    isOutlier: false,
    outlierReason: null,
    filterStatus: 'accepted',
    excludeReason: null,
    ...overrides,
  };
}

function parseSseFrames(body: string): Array<{ event: string; data: Record<string, unknown> }> {
  return body
    .split('\n\n')
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      let event = 'message';
      let dataStr = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      return { event, data: JSON.parse(dataStr) as Record<string, unknown> };
    });
}

let app: FastifyInstance | null = null;

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
});

describe('GET /api/prices/stream SSE', () => {
  it('returns 400 JSON when required query params are missing', async () => {
    app = await buildApp(makeConfig());
    const response = await app.inject({
      method: 'GET',
      url: '/api/prices/stream?productId=238746',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_QUERY');
  });

  it('streams fast Tier 1 results before slow Tier 2 and isolates adapter errors', async () => {
    const fastEbay: PriceSourceAdapter = {
      id: 'ebay_bin',
      label: 'eBay BIN',
      tier: 1,
      timeoutMs: 2000,
      async fetchOffers() {
        return {
          fetchedAt: '2026-12-27T17:00:00.000Z',
          env: 'production',
          offers: [
            makeOffer({ itemId: 'ok', landedPrice: 440 }),
            makeOffer({ itemId: 'pack', title: 'Modern Horizons 2 Single Booster Pack', landedPrice: 12 }),
          ],
        };
      },
    };

    const failingManaPool: PriceSourceAdapter = {
      id: 'manapool',
      label: 'Mana Pool',
      tier: 1,
      timeoutMs: 2000,
      async fetchOffers() {
        throw new SourceAdapterError('UPSTREAM_ERROR', 'Mana Pool down');
      },
    };

    const slowGoogle: PriceSourceAdapter = {
      id: 'google_shopping',
      label: 'Google Shopping',
      tier: 2,
      timeoutMs: 2000,
      async fetchOffers() {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return {
          fetchedAt: '2026-12-27T17:00:00.060Z',
          env: 'production',
          offers: [
            makeOffer({
              source: 'google_shopping',
              sourceLabel: 'Walmart',
              merchantName: 'Walmart',
              sourceGroup: 'big_box',
              itemId: 'walmart-1',
              landedPrice: 435,
            }),
          ],
        };
      },
    };

    app = await buildApp(makeConfig(), { adapters: [fastEbay, failingManaPool, slowGoogle] });
    const response = await app.inject({
      method: 'GET',
      url: '/api/prices/stream?productId=238746&title=Modern+Horizons+2+Set+Booster+Box&categoryId=1&isSealed=true&includeGoogleShopping=true',
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');

    const frames = parseSseFrames(response.body);
    const ebayIdx = frames.findIndex(
      (f) => f.event === 'source_results' && f.data.source === 'ebay_bin',
    );
    const googleIdx = frames.findIndex(
      (f) => f.event === 'source_results' && f.data.source === 'google_shopping',
    );
    const errorFrame = frames.find(
      (f) => f.event === 'source_error' && f.data.source === 'manapool',
    );
    const completeFrame = frames.find((f) => f.event === 'complete');

    expect(ebayIdx).toBeGreaterThanOrEqual(0);
    expect(googleIdx).toBeGreaterThan(ebayIdx);
    expect(errorFrame).toBeDefined();
    expect(completeFrame?.data.totalOffers).toBe(2);
    expect(completeFrame?.data.totalFiltered).toBe(1);
  });

  it('emits source_skipped immediately when includeGoogleShopping=false', async () => {
    let googleCalled = false;
    const googleAdapter: PriceSourceAdapter = {
      id: 'google_shopping',
      label: 'Google Shopping',
      tier: 2,
      timeoutMs: 2000,
      shouldSkip(ctx) {
        return ctx.includeGoogleShopping ? null : 'Paused (toggle SerpApi ON to search)';
      },
      async fetchOffers() {
        googleCalled = true;
        return { fetchedAt: '2026-12-27T17:00:00.000Z', offers: [] };
      },
    };

    app = await buildApp(makeConfig(), { adapters: [googleAdapter] });
    const response = await app.inject({
      method: 'GET',
      url: '/api/prices/stream?productId=238746&title=Modern+Horizons+2+Set+Booster+Box&includeGoogleShopping=false',
    });

    const frames = parseSseFrames(response.body);
    expect(googleCalled).toBe(false);
    expect(frames.some((f) => f.event === 'source_skipped' && f.data.source === 'google_shopping')).toBe(
      true,
    );
  });
});
