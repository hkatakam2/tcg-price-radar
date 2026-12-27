import { describe, expect, it } from 'vitest';
import { runCatalogSeed } from '../mappings/catalogSeeder.js';
import { InMemoryProductMappingRepository } from '../mappings/repository.js';

function createMockFetch(routes: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body = routes[url];
    if (!body) {
      return new Response('Not found', { status: 404 });
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('catalogSeeder', () => {
  it('seeds sealed products with leading-zero UPCs and merges Mana Pool IDs without overwriting user_verified fields', async () => {
    const repo = new InMemoryProductMappingRepository();
    await repo.ensureBaseline({
      tcgplayerId: 236353,
      title: 'Modern Horizons 2 - Set Booster Box',
    });
    // Lock in a user-verified UPC so seeder must NOT overwrite it.
    await repo.applyUserOverride(236353, { upc: '036000291452' });

    const fetchImpl = createMockFetch({
      'https://manapool.com/api/v1/products/sealed?tcgplayer_ids=236353&tcgplayer_ids=236349': {
        data: [
          { tcgplayer_product_id: 236353, product_id: 'mp-mh2-set-box' },
          { tcgplayer_product_id: 236349, product_id: 'mp-mh2-collector-pack' },
        ],
      },
      'https://tcgcsv.com/tcgplayer/1/groups': {
        results: [{ groupId: 2809, name: 'Modern Horizons 2', categoryId: 1 }],
      },
      'https://tcgcsv.com/tcgplayer/1/2809/products': {
        results: [
          {
            productId: 236353,
            name: 'Modern Horizons 2 - Set Booster Box',
            categoryId: 1,
            groupId: 2809,
            extendedData: [{ name: 'UPC', value: '0630509925568' }],
          },
          {
            productId: 236349,
            name: 'Modern Horizons 2 - Collector Booster Pack',
            categoryId: 1,
            groupId: 2809,
            extendedData: [{ name: 'UPC', value: '0630509925575' }],
          },
          {
            productId: 999999,
            name: 'Ragavan, Nimble Pilferer',
            categoryId: 1,
            groupId: 2809,
            extendedData: [{ name: 'OracleText', value: 'Dash...' }],
          },
        ],
      },
    });

    const summary = await runCatalogSeed(repo, {
      categories: [1],
      groupIds: [2809],
      fetchImpl,
    });

    expect(summary.groupsProcessed).toBe(1);
    expect(summary.productsScanned).toBe(3);
    expect(summary.skippedUserVerified).toBe(1);
    expect(summary.upcsAdded).toBe(1);
    expect(summary.manapoolLinked).toBe(2);

    const box = await repo.getByTcgplayerId(236353);
    expect(box?.upc).toBe('036000291452'); // preserved user_verified UPC
    expect(box?.manapoolId).toBe('mp-mh2-set-box'); // merged missing field

    const pack = await repo.getByTcgplayerId(236349);
    expect(pack?.upc).toBe('0630509925575'); // leading zero preserved
    expect(pack?.matchSource).toBe('upc_resolved');
    expect(pack?.manapoolId).toBe('mp-mh2-collector-pack');

    // Non-sealed single card should not be seeded
    expect(await repo.getByTcgplayerId(999999)).toBeNull();
  });
});
