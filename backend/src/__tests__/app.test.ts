import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import type { AppConfig } from '../config.js';
import { EbayAuthClient } from '../ebay/auth.js';
import { EbayBrowseClient } from '../ebay/client.js';
import type { PriceLookupResponse } from '../types.js';
import { buildMockEbayResponse } from './ebayFixture.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 3001,
    host: '127.0.0.1',
    nodeEnv: 'test',
    corsOrigin: '*',
    ebayEnv: 'sandbox',
    ebayClientId: '',
    ebayClientSecret: '',
    ebayMarketplaceId: 'EBAY_US',
    ebayResultLimit: 10,
    ebayTimeoutMs: 5000,
    manapoolBaseUrl: 'https://manapool.com/api/v1',
    manapoolTimeoutMs: 5000,
    manapoolEmail: '',
    manapoolAccessToken: '',
    googleShoppingProvider: 'serpapi',
    serpapiApiKey: '',
    serpapiBaseUrl: 'https://serpapi.com',
    googleShoppingTimeoutMs: 5000,
    googleShoppingResultLimit: 10,
    ...overrides,
  };
}

function makeStubEbayClient(): EbayBrowseClient {
  const authClient = new EbayAuthClient({
    baseUrl: 'https://api.sandbox.ebay.com',
    clientId: 'test-id',
    clientSecret: 'test-secret',
    timeoutMs: 5000,
    fetchImpl: async () =>
      new Response(JSON.stringify({ access_token: 'test-token', expires_in: 7200 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });

  return new EbayBrowseClient({
    env: 'sandbox',
    baseUrl: 'https://api.sandbox.ebay.com',
    marketplaceId: 'EBAY_US',
    timeoutMs: 5000,
    authClient,
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      const query = url.searchParams.get('q') ?? '';
      return new Response(JSON.stringify(buildMockEbayResponse(query)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
}

let app: FastifyInstance | null = null;

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
});

describe('Backend HTTP API', () => {
  it('returns health status on GET /health', async () => {
    app = await buildApp(makeConfig());
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe('ok');
    expect(body.ebayEnv).toBe('sandbox');
    expect(body.credentialsConfigured).toBe(false);
    expect('ebayMode' in body).toBe(false);
  });

  it('validates required query parameters on GET /api/prices', async () => {
    app = await buildApp(makeConfig());

    const missingProductId = await app.inject({
      method: 'GET',
      url: '/api/prices?title=Test',
    });
    expect(missingProductId.statusCode).toBe(400);
    expect(missingProductId.json().error.code).toBe('INVALID_QUERY');

    const missingTitle = await app.inject({
      method: 'GET',
      url: '/api/prices?productId=238746',
    });
    expect(missingTitle.statusCode).toBe(400);
    expect(missingTitle.json().error.code).toBe('INVALID_QUERY');
  });

  it('returns classified, filtered, and outlier-flagged offers via stubbed eBay client', async () => {
    app = await buildApp(makeConfig(), { ebayClient: makeStubEbayClient() });

    const response = await app.inject({
      method: 'GET',
      url: '/api/prices?productId=238746&title=Modern+Horizons+2+Set+Booster+Box&isSealed=true&tcgMarketPrice=150',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as PriceLookupResponse;
    expect(body.productId).toBe(238746);
    expect(body.source.id).toBe('ebay_bin');
    expect(body.source.env).toBe('sandbox');
    expect(body.classification.productType).toBe('set_booster_box');
    expect(body.classification.language).toBe('en');
    expect(body.filteredCount).toBe(4);

    const accepted = body.offers.filter((o) => o.filterStatus === 'accepted');
    const excluded = body.offers.filter((o) => o.filterStatus === 'excluded');
    expect(accepted).toHaveLength(4);
    expect(excluded).toHaveLength(4);

    // Non-outliers come first, followed by the $45.00 outlier (< 40% of $150).
    expect(accepted.map((o) => o.landedPrice)).toEqual([112.99, 117.45, 119.0, 45.0]);
    expect(accepted[3]?.isOutlier).toBe(true);
    expect(accepted[3]?.outlierReason).toContain('30%');
  });

  it('skips outlier flagging when tcgMarketPrice is omitted', async () => {
    app = await buildApp(makeConfig(), { ebayClient: makeStubEbayClient() });

    const response = await app.inject({
      method: 'GET',
      url: '/api/prices?productId=238746&title=Modern+Horizons+2+Set+Booster+Box&isSealed=true',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as PriceLookupResponse;
    const accepted = body.offers.filter((o) => o.filterStatus === 'accepted');
    expect(accepted.every((o) => !o.isOutlier)).toBe(true);
  });

  it('preserves Japanese listings when source title is Japanese', async () => {
    app = await buildApp(makeConfig(), { ebayClient: makeStubEbayClient() });

    const response = await app.inject({
      method: 'GET',
      url: '/api/prices?productId=999999&title=Modern+Horizons+2+Japanese+Set+Booster+Box&isSealed=true&tcgMarketPrice=150',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as PriceLookupResponse;
    expect(body.classification.language).toBe('ja');
    expect(body.classification.negativeKeywords).not.toContain('-japanese');
    expect(body.classification.negativeKeywords).not.toContain('-jp');
    expect(body.filteredCount).toBe(3);
  });

  it('returns structured 503 error when credentials are missing', async () => {
    app = await buildApp(makeConfig({ ebayClientId: '', ebayClientSecret: '' }));

    const response = await app.inject({
      method: 'GET',
      url: '/api/prices?productId=238746&title=Modern+Horizons+2',
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('MISSING_CREDENTIALS');
  });
});
