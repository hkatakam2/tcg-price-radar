import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { InMemoryProductMappingRepository } from '../mappings/repository.js';
import type { PriceSourceAdapter } from '../sources/types.js';

function createTestConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    EBAY_ENV: 'sandbox',
  });
}

describe('mapping REST routes and stream integration', () => {
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];

  afterEach(async () => {
    while (apps.length > 0) {
      await apps.pop()!.close();
    }
  });

  it('supports PUT, GET, validation 400, and DELETE field reset', async () => {
    const repo = new InMemoryProductMappingRepository();
    const app = await buildApp(createTestConfig(), { mappingRepo: repo, adapters: [] });
    apps.push(app);

    const missingRes = await app.inject({
      method: 'GET',
      url: '/api/products/236353/mapping',
    });
    expect(missingRes.statusCode).toBe(404);

    const badRes = await app.inject({
      method: 'PUT',
      url: '/api/products/236353/mapping',
      payload: { upc: '036000291459' },
    });
    expect(badRes.statusCode).toBe(400);
    expect(badRes.json().error.fieldErrors.upc).toContain('check digit');

    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/products/236353/mapping',
      payload: {
        upc: '036000291452',
        verifiedUrls: { bestbuy: 'https://www.bestbuy.com/site/mh2' },
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().mapping.upc).toBe('036000291452');
    expect(putRes.json().mapping.matchSource).toBe('user_verified');

    const mergeRes = await app.inject({
      method: 'PUT',
      url: '/api/products/236353/mapping',
      payload: { asin: 'B08XXXXXX1' },
    });
    expect(mergeRes.statusCode).toBe(200);
    expect(mergeRes.json().mapping.upc).toBe('036000291452');
    expect(mergeRes.json().mapping.asin).toBe('B08XXXXXX1');

    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/products/236353/mapping/asin',
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().mapping.asin).toBeNull();
    expect(delRes.json().mapping.upc).toBe('036000291452');
  });

  it('emits mapping_resolved and passes resolved UPC into adapters during /api/prices/stream', async () => {
    const repo = new InMemoryProductMappingRepository();
    await repo.ensureBaseline({
      tcgplayerId: 236353,
      title: 'Modern Horizons 2 Set Booster Box',
    });
    await repo.applyUserOverride(236353, { upc: '036000291452' });

    const seenUpcs: Array<string | null | undefined> = [];
    const spyAdapter: PriceSourceAdapter = {
      id: 'ebay_bin',
      label: 'eBay BIN',
      tier: 1,
      timeoutMs: 2000,
      fetchOffers: vi.fn(async (ctx) => {
        seenUpcs.push(ctx.mapping?.upc);
        return {
          offers: [],
          fetchedAt: new Date().toISOString(),
          enrichment: { upc: '0195166201856' }, // must NOT overwrite verified UPC
        };
      }),
    };

    const app = await buildApp(createTestConfig(), { mappingRepo: repo, adapters: [spyAdapter] });
    apps.push(app);

    const res = await app.inject({
      method: 'GET',
      url: '/api/prices/stream?productId=236353&title=Modern+Horizons+2+Set+Booster+Box',
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('event: mapping_resolved');
    expect(seenUpcs).toEqual(['036000291452']);

    const after = await repo.getByTcgplayerId(236353);
    expect(after?.upc).toBe('036000291452');
  });
});
