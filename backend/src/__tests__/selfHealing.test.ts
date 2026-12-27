import { describe, expect, it, vi } from 'vitest';
import { InMemoryProductMappingRepository } from '../mappings/repository.js';
import { evaluateSelfHeal, resolveConsensusUpc } from '../mappings/selfHealing.js';
import { runMultiSourceStream } from '../sources/orchestrator.js';
import type { PriceSourceAdapter, StreamEvent } from '../sources/types.js';
import type { Offer } from '../types.js';

function makeOffer(overrides: Partial<Offer>): Offer {
  return {
    source: 'ebay_bin',
    sourceLabel: 'eBay BIN',
    merchantName: 'eBay',
    sourceGroup: 'marketplace',
    stockStatus: 'in_stock',
    itemId: 'item-1',
    title: 'Modern Horizons 2 Set Booster Box',
    itemPrice: 400,
    shippingPrice: 0,
    shippingUnknown: false,
    landedPrice: 400,
    currency: 'USD',
    inStock: true,
    condition: 'New',
    url: 'https://www.ebay.com/itm/111222333444',
    matchConfidence: 'upc',
    fetchedAt: new Date().toISOString(),
    isOutlier: false,
    outlierReason: null,
    filterStatus: 'accepted',
    excludeReason: null,
    ...overrides,
  };
}

describe('consensus UPC enrichment & automatic self-healing', () => {
  it('requires 2+ independent valid observations before promoting a UPC', () => {
    const single = resolveConsensusUpc([{ source: 'ebay_bin', upc: '036000291452' }], []);
    expect(single.primaryUpc).toBeNull();

    const consensus = resolveConsensusUpc(
      [
        { source: 'ebay_bin', upc: '036000291452' },
        { source: 'google_shopping', upc: '036000291452' },
        { source: 'ebay_bin', upc: '0195166201856' },
      ],
      [],
    );
    expect(consensus.primaryUpc).toBe('036000291452');
    expect(consensus.altUpcs).toEqual([]);
  });

  it('ignores quarantined UPCs during consensus resolution', () => {
    const res = resolveConsensusUpc(
      [
        { source: 'ebay_bin', upc: '036000291452' },
        { source: 'google_shopping', upc: '036000291452' },
      ],
      ['036000291452'],
    );
    expect(res.primaryUpc).toBeNull();
  });

  it('never auto-heals a user_verified UPC even if all offers are outliers', async () => {
    const repo = new InMemoryProductMappingRepository();
    const mapping = await repo.applyUserOverride(236353, { upc: '036000291452' });
    const decision = evaluateSelfHeal({
      mapping,
      allOffers: [makeOffer({ isOutlier: true, matchConfidence: 'upc', itemPrice: 50, landedPrice: 50 })],
      upcSourceCount: 1,
      upcFallbackCount: 0,
    });
    expect(decision.shouldHeal).toBe(false);
  });

  it('quarantines an auto-resolved UPC when every UPC match is an outlier, emits mapping_healed, and retries via title search', async () => {
    const repo = new InMemoryProductMappingRepository();
    await repo.applyCatalogSeed({
      tcgplayerId: 236353,
      title: 'Modern Horizons 2 Set Booster Box',
      categoryId: 1,
      setName: 'Modern Horizons 2',
      productType: 'set_booster_box',
      isSealed: true,
      upc: '0630509925568',
      catalogSource: 'tcgcsv',
    });
    const mapping = (await repo.getByTcgplayerId(236353))!;

    let calls = 0;
    const adapter: PriceSourceAdapter = {
      id: 'ebay_bin',
      label: 'eBay BIN',
      tier: 1,
      timeoutMs: 2000,
      fetchOffers: vi.fn(async (ctx) => {
        calls += 1;
        if (ctx.mapping?.upc) {
          // Bad barcode returns a cheap loose pack ($10 vs $500 market -> outlier)
          return {
            offers: [makeOffer({ itemPrice: 10, landedPrice: 10, matchConfidence: 'upc' })],
            fetchedAt: new Date().toISOString(),
          };
        }
        // Fallback title search returns a clean box offer
        return {
          offers: [makeOffer({ itemPrice: 450, landedPrice: 450, matchConfidence: 'title' })],
          fetchedAt: new Date().toISOString(),
        };
      }),
    };

    const events: StreamEvent[] = [];
    await runMultiSourceStream(
      [adapter],
      {
        productId: 236353,
        title: 'Modern Horizons 2 Set Booster Box',
        categoryId: 1,
        isSealed: true,
        includeGoogleShopping: false,
        limit: 10,
        productType: 'set_booster_box',
        language: 'en',
        effectiveQuery: 'Modern Horizons 2 Set Booster Box',
        negativeKeywords: ['-pack'],
        tcgMarketPrice: 500,
        outlierThresholdPct: 40,
        mapping,
      },
      (event) => events.push(event),
      new AbortController().signal,
      {
        onEnrichment: (patch) => repo.applyAutoEnrichment(236353, patch),
        onSelfHeal: (badUpc, reason) => repo.quarantineBadUpc(236353, badUpc, reason),
        onUpcZeroHit: () => repo.recordUpcZeroHit(236353),
        onUpcHit: () => repo.resetUpcZeroHits(236353),
      },
    );

    expect(calls).toBe(2);
    const healedEvt = events.find((e) => e.event === 'mapping_healed');
    expect(healedEvt).toBeDefined();
    if (healedEvt && healedEvt.event === 'mapping_healed') {
      expect(healedEvt.data.badValue).toBe('0630509925568');
    }

    const updated = await repo.getByTcgplayerId(236353);
    expect(updated?.upc).toBeNull();
    expect(updated?.quarantinedUpcs).toContain('0630509925568');
  });
});
