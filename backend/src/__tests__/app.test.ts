import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import type { AppConfig } from '../config.js';
import type { PriceLookupResponse } from '../types.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 3001,
    host: '127.0.0.1',
    nodeEnv: 'test',
    corsOrigin: '*',
    ebayMode: 'mock',
    ebayEnv: 'sandbox',
    ebayClientId: '',
    ebayClientSecret: '',
    ebayMarketplaceId: 'EBAY_US',
    ebayResultLimit: 10,
    ebayTimeoutMs: 5000,
    ...overrides,
  };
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
    expect(body.ebayMode).toBe('mock');
    expect(body.ebayEnv).toBe('sandbox');
    expect(body.credentialsConfigured).toBe(false);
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

  it('returns normalized sorted offers in mock mode', async () => {
    app = await buildApp(makeConfig({ ebayMode: 'mock' }));

    const response = await app.inject({
      method: 'GET',
      url: '/api/prices?productId=238746&title=Modern+Horizons+2+Set+Booster+Box&isSealed=true',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as PriceLookupResponse;
    expect(body.productId).toBe(238746);
    expect(body.source.id).toBe('ebay_bin');
    expect(body.source.mode).toBe('mock');
    expect(body.offers.length).toBeGreaterThan(0);
    expect(body.offers[0]!.landedPrice).toBeLessThanOrEqual(body.offers[1]!.landedPrice);
  });

  it('returns structured 503 error in live mode when credentials are missing', async () => {
    app = await buildApp(makeConfig({ ebayMode: 'live', ebayClientId: '', ebayClientSecret: '' }));

    const response = await app.inject({
      method: 'GET',
      url: '/api/prices?productId=238746&title=Modern+Horizons+2',
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('MISSING_CREDENTIALS');
  });
});
