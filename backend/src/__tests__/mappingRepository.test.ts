import { describe, expect, it } from 'vitest';
import { InMemoryProductMappingRepository } from '../mappings/repository.js';

describe('ProductMappingRepository invariants', () => {
  it('merges user overrides without wiping unrelated verified fields', async () => {
    const repo = new InMemoryProductMappingRepository();
    await repo.ensureBaseline({
      tcgplayerId: 236353,
      title: 'Modern Horizons 2 - Set Booster Box',
      categoryId: 1,
      productType: 'set_booster_box',
      isSealed: true,
      language: 'en',
    });

    await repo.applyUserOverride(236353, {
      upc: '036000291452',
      verifiedUrls: {
        bestbuy: 'https://www.bestbuy.com/site/mh2',
      },
    });

    const updated = await repo.applyUserOverride(236353, {
      asin: 'B08XXXXXX1',
      verifiedUrls: {
        walmart: 'https://www.walmart.com/ip/mh2',
      },
    });

    expect(updated.upc).toBe('036000291452');
    expect(updated.asin).toBe('B08XXXXXX1');
    expect(updated.verifiedUrls.bestbuy).toBe('https://www.bestbuy.com/site/mh2');
    expect(updated.verifiedUrls.walmart).toBe('https://www.walmart.com/ip/mh2');
    expect(updated.matchSource).toBe('user_verified');
  });

  it('never overwrites user_verified fields during auto-enrichment', async () => {
    const repo = new InMemoryProductMappingRepository();
    await repo.ensureBaseline({
      tcgplayerId: 238746,
      title: 'AFR Collector Booster',
    });

    await repo.applyUserOverride(238746, {
      upc: '036000291452',
    });

    const afterEnrich = await repo.applyAutoEnrichment(238746, {
      upc: '0195166201856',
      manapoolId: 'mp_afr_01',
    });

    expect(afterEnrich?.upc).toBe('036000291452');
    expect(afterEnrich?.manapoolId).toBe('mp_afr_01');
    expect(afterEnrich?.matchSource).toBe('user_verified');
  });

  it('upgrades auto mapping to upc_resolved when auto-enrichment finds a UPC', async () => {
    const repo = new InMemoryProductMappingRepository();
    await repo.ensureBaseline({
      tcgplayerId: 500001,
      title: 'Test Sealed Box',
    });

    const enriched = await repo.applyAutoEnrichment(500001, {
      upc: '0195166201856',
    });

    expect(enriched?.upc).toBe('0195166201856');
    expect(enriched?.matchSource).toBe('upc_resolved');
  });

  it('resets a single field without clearing unrelated fields', async () => {
    const repo = new InMemoryProductMappingRepository();
    await repo.ensureBaseline({
      tcgplayerId: 236353,
      title: 'MH2 Box',
    });

    await repo.applyUserOverride(236353, {
      upc: '036000291452',
      asin: 'B08XXXXXX1',
      verifiedUrls: {
        bestbuy: 'https://www.bestbuy.com/site/mh2',
        walmart: 'https://www.walmart.com/ip/mh2',
      },
    });

    const afterReset = await repo.resetField(236353, 'verified_urls.bestbuy');
    expect(afterReset?.verifiedUrls.bestbuy).toBeUndefined();
    expect(afterReset?.verifiedUrls.walmart).toBe('https://www.walmart.com/ip/mh2');
    expect(afterReset?.upc).toBe('036000291452');
    expect(afterReset?.asin).toBe('B08XXXXXX1');
  });
});
