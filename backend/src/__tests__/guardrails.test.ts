import { describe, expect, it } from 'vitest';
import { classifyProduct, detectLanguage } from '../guardrails/classifier.js';
import { applyGuardrails } from '../guardrails/filterPipeline.js';
import { buildEbayQuery } from '../guardrails/queryBuilder.js';
import type { Offer } from '../types.js';

function makeOffer(overrides: Partial<Offer>): Offer {
  const itemPrice = overrides.itemPrice ?? 120;
  const shippingPrice = overrides.shippingPrice === undefined ? 0 : overrides.shippingPrice;
  return {
    source: 'ebay_bin',
    sourceLabel: 'eBay BIN',
    itemId: overrides.itemId ?? 'v1|1|0',
    title: overrides.title ?? 'Modern Horizons 2 Set Booster Box Factory Sealed',
    itemPrice,
    shippingPrice,
    shippingUnknown: overrides.shippingUnknown ?? false,
    landedPrice: overrides.landedPrice ?? itemPrice + (shippingPrice ?? 0),
    currency: 'USD',
    inStock: true,
    condition: overrides.condition ?? 'New',
    url: 'https://www.ebay.com/itm/1',
    matchConfidence: 'title',
    fetchedAt: '2026-12-27T00:00:00.000Z',
    isOutlier: false,
    outlierReason: null,
    filterStatus: 'accepted',
    excludeReason: null,
  };
}

describe('classifyProduct & detectLanguage', () => {
  it('classifies MTG and Pokemon sealed product types accurately', () => {
    expect(classifyProduct('Modern Horizons 2 Set Booster Box', true)).toEqual({
      productType: 'set_booster_box',
      language: 'en',
    });
    expect(classifyProduct('Foundations Collector Booster Display', true)).toEqual({
      productType: 'collector_booster_box',
      language: 'en',
    });
    expect(classifyProduct('Dominaria Remastered Draft Booster Box', true)).toEqual({
      productType: 'draft_booster_box',
      language: 'en',
    });
    expect(classifyProduct('Murders at Karlov Manor Play Booster Box', true)).toEqual({
      productType: 'play_booster_box',
      language: 'en',
    });
    expect(classifyProduct('Pokemon Prismatic Evolutions Elite Trainer Box', true)).toEqual({
      productType: 'etb',
      language: 'en',
    });
    expect(classifyProduct('Pokemon 151 Booster Bundle', true)).toEqual({
      productType: 'bundle',
      language: 'en',
    });
    expect(classifyProduct('Commander Masters Commander Deck', true)).toEqual({
      productType: 'commander_deck',
      language: 'en',
    });
    expect(classifyProduct('Modern Horizons 3 Single Booster Pack', true)).toEqual({
      productType: 'single_pack',
      language: 'en',
    });
    expect(classifyProduct('Modern Horizons 2 Set Booster Box Case of 6', true)).toEqual({
      productType: 'case',
      language: 'en',
    });
  });

  it('does not misclassify acrylic/protective cases as sealed master cases', () => {
    expect(
      classifyProduct('Pokemon 151 Booster Box with Acrylic Case Protector', true).productType,
    ).toBe('booster_box');
  });

  it('detects non-English languages from text and Unicode script', () => {
    expect(detectLanguage('Pokemon 151 Japanese Booster Box')).toBe('ja');
    expect(detectLanguage('ポケモンカード 151 BOX')).toBe('ja');
    expect(detectLanguage('Pokemon Evolving Skies Korean Booster Box')).toBe('ko');
    expect(detectLanguage('Pokemon Simplified Chinese Gift Box')).toBe('zh');
    expect(detectLanguage('MTG Modern Horizons 2 German Display')).toBe('de');
    expect(detectLanguage('MTG Modern Horizons 2 Set Booster Box')).toBe('en');
  });
});

describe('buildEbayQuery', () => {
  it('adds targeted negative keywords for English booster boxes without bare -pack', () => {
    const result = buildEbayQuery('Modern Horizons 2 Set Booster Box', {
      productType: 'set_booster_box',
      language: 'en',
    });

    expect(result.negativeKeywords).toContain('-"booster pack"');
    expect(result.negativeKeywords).toContain('-empty');
    expect(result.negativeKeywords).toContain('-case');
    expect(result.negativeKeywords).toContain('-japanese');
    expect(result.negativeKeywords).toContain('-jp');
    expect(result.negativeKeywords).not.toContain('-pack');
    expect(result.effectiveQuery.length).toBeLessThanOrEqual(280);
  });

  it('does not add -japanese or -jp when source product itself is Japanese', () => {
    const result = buildEbayQuery('Pokemon 151 Japanese Booster Box', {
      productType: 'booster_box',
      language: 'ja',
    });

    expect(result.negativeKeywords).not.toContain('-japanese');
    expect(result.negativeKeywords).not.toContain('-jp');
    expect(result.negativeKeywords).toContain('-korean');
    expect(result.negativeKeywords).toContain('-chinese');
  });
});

describe('applyGuardrails', () => {
  it('excludes single packs, empty boxes, cases, repacks, wrong language, wrong subtype, and non-new condition', () => {
    const offers: Offer[] = [
      makeOffer({
        itemId: 'good-1',
        title: '1x Modern Horizons 2 Set Booster Box - Factory Sealed (NOT a pack)',
        landedPrice: 145,
      }),
      makeOffer({
        itemId: 'good-2',
        title: 'Modern Horizons 2 Set Booster Display 30 Packs Factory Sealed',
        landedPrice: 150,
      }),
      makeOffer({
        itemId: 'pack',
        title: 'Modern Horizons 2 Single Booster Pack New Sealed',
        landedPrice: 6.5,
      }),
      makeOffer({
        itemId: 'empty',
        title: 'Modern Horizons 2 Set Booster Box Empty Display Box Only',
        landedPrice: 9.99,
      }),
      makeOffer({
        itemId: 'case',
        title: 'Modern Horizons 2 Set Booster Box Sealed Case of 6',
        landedPrice: 800,
      }),
      makeOffer({
        itemId: 'lot',
        title: '2x Modern Horizons 2 Set Booster Box Lot of 2',
        landedPrice: 280,
      }),
      makeOffer({
        itemId: 'repack',
        title: 'Modern Horizons 2 Set Booster Box Custom Repack',
        landedPrice: 40,
      }),
      makeOffer({
        itemId: 'jp',
        title: 'Modern Horizons 2 Set Booster Box Japanese JP Version',
        landedPrice: 95,
      }),
      makeOffer({
        itemId: 'wrong-subtype',
        title: 'Modern Horizons 2 Draft Booster Box New Sealed',
        landedPrice: 140,
      }),
      makeOffer({
        itemId: 'used',
        title: 'Modern Horizons 2 Set Booster Box',
        condition: 'Used',
        landedPrice: 110,
      }),
    ];

    const result = applyGuardrails(offers, {
      sourceTitle: 'Modern Horizons 2 Set Booster Box',
      productType: 'set_booster_box',
      language: 'en',
      isSealed: true,
      tcgMarketPrice: 160,
      outlierThresholdPct: 40,
    });

    const acceptedIds = result
      .filter((o) => o.filterStatus === 'accepted')
      .map((o) => o.itemId);
    expect(acceptedIds).toEqual(['good-1', 'good-2']);

    const excludedIds = result
      .filter((o) => o.filterStatus === 'excluded')
      .map((o) => o.itemId);
    expect(excludedIds).toHaveLength(8);
    expect(excludedIds).toEqual(
      expect.arrayContaining(['pack', 'empty', 'case', 'lot', 'repack', 'jp', 'wrong-subtype', 'used']),
    );
  });

  it('keeps Japanese listings when the source product is Japanese', () => {
    const offers: Offer[] = [
      makeOffer({
        itemId: 'jp-ok',
        title: 'Pokemon 151 Japanese Booster Box Factory Sealed',
        landedPrice: 89.99,
      }),
      makeOffer({
        itemId: 'en-wrong',
        title: 'Pokemon 151 English Booster Box Factory Sealed',
        landedPrice: 110.0,
      }),
    ];

    const result = applyGuardrails(offers, {
      sourceTitle: 'Pokemon 151 Japanese Booster Box',
      productType: 'booster_box',
      language: 'ja',
      isSealed: true,
      tcgMarketPrice: 100,
    });

    expect(result.find((o) => o.itemId === 'jp-ok')?.filterStatus).toBe('accepted');
    expect(result.find((o) => o.itemId === 'en-wrong')?.filterStatus).toBe('excluded');
  });

  it('flags offers below outlierThresholdPct and sorts non-outliers ahead of outliers', () => {
    const offers: Offer[] = [
      makeOffer({ itemId: 'outlier', landedPrice: 45 }),
      makeOffer({ itemId: 'normal-low', landedPrice: 115 }),
      makeOffer({ itemId: 'boundary', landedPrice: 60 }), // exactly 40% of 150 -> not outlier
    ];

    const result = applyGuardrails(offers, {
      sourceTitle: 'Modern Horizons 2 Set Booster Box',
      productType: 'set_booster_box',
      language: 'en',
      isSealed: true,
      tcgMarketPrice: 150,
      outlierThresholdPct: 40,
    });

    expect(result.map((o) => o.itemId)).toEqual(['boundary', 'normal-low', 'outlier']);
    expect(result.find((o) => o.itemId === 'boundary')?.isOutlier).toBe(false);
    expect(result.find((o) => o.itemId === 'normal-low')?.isOutlier).toBe(false);
    const outlier = result.find((o) => o.itemId === 'outlier');
    expect(outlier?.isOutlier).toBe(true);
    expect(outlier?.outlierReason).toContain('30%');
  });

  it('skips outlier flagging cleanly when tcgMarketPrice is missing or zero', () => {
    const offers: Offer[] = [makeOffer({ itemId: 'cheap', landedPrice: 15 })];

    const withNull = applyGuardrails(offers, {
      sourceTitle: 'Modern Horizons 2 Set Booster Box',
      productType: 'set_booster_box',
      language: 'en',
      isSealed: true,
      tcgMarketPrice: null,
    });
    expect(withNull[0]?.isOutlier).toBe(false);
    expect(withNull[0]?.outlierReason).toBeNull();

    const withZero = applyGuardrails(offers, {
      sourceTitle: 'Modern Horizons 2 Set Booster Box',
      productType: 'set_booster_box',
      language: 'en',
      isSealed: true,
      tcgMarketPrice: 0,
    });
    expect(withZero[0]?.isOutlier).toBe(false);
    expect(withZero[0]?.outlierReason).toBeNull();
  });

  it('catches real-world live eBay noise (multi-variation, Japan, codes, hangers, protectors) and keeps 1 X 151', () => {
    const mh2Result = applyGuardrails(
      [
        makeOffer({
          itemId: 'choose-your',
          title: 'MTG SEALED BOOSTER BOXES **CHOOSE YOUR SET** Magic the Gathering [SLG]',
          landedPrice: 339.99,
        }),
      ],
      {
        sourceTitle: 'Modern Horizons 2 Set Booster Box',
        productType: 'set_booster_box',
        language: 'en',
        isSealed: true,
        tcgMarketPrice: 440,
      },
    );
    expect(mh2Result[0]?.filterStatus).toBe('excluded');
    expect(mh2Result[0]?.excludeReason).toBe('Multi-variation / pick-your-item listing');

    const mh3Result = applyGuardrails(
      [
        makeOffer({
          itemId: 'japan-box',
          title: 'MTG Magic The Gathering Modern Horizons 3 Collector Booster Japan New/Sealed BOX',
          landedPrice: 766.56,
        }),
      ],
      {
        sourceTitle: 'Modern Horizons 3 Collector Booster Box',
        productType: 'collector_booster_box',
        language: 'en',
        isSealed: true,
        tcgMarketPrice: 420,
      },
    );
    expect(mh3Result[0]?.filterStatus).toBe('excluded');
    expect(mh3Result[0]?.excludeReason).toBe('Language mismatch (Japanese)');

    const etbResult = applyGuardrails(
      [
        makeOffer({
          itemId: 'ptcgo-code',
          title: 'S&V 151 - Elite Trainer Box - Pokemon PTCGO - Online Code Card - eBay Message',
          landedPrice: 1.92,
        }),
        makeOffer({
          itemId: 'protector',
          title: 'UV Resistant Pokemon Surging Sparks Elite Trainer Box Booster Bundle Protector',
          landedPrice: 17.0,
        }),
        makeOffer({
          itemId: 'valid-1x151',
          title: '1 X 151 Elite Trainer Box Factory Sealed',
          landedPrice: 145.0,
        }),
      ],
      {
        sourceTitle: 'Pokemon 151 Elite Trainer Box',
        productType: 'etb',
        language: 'en',
        isSealed: true,
        tcgMarketPrice: 150,
      },
    );
    expect(etbResult.find((o) => o.itemId === 'ptcgo-code')?.excludeReason).toBe(
      'Digital / online code card listing',
    );
    expect(etbResult.find((o) => o.itemId === 'protector')?.excludeReason).toBe(
      'Protector / accessory listing',
    );
    expect(etbResult.find((o) => o.itemId === 'valid-1x151')?.filterStatus).toBe('accepted');

    const hangerResult = applyGuardrails(
      [
        makeOffer({
          itemId: 'hanger',
          title: 'Pokemon Scarlet & Violet Surging Sparks Hanger Box - 3 Booster Packs New Sealed',
          landedPrice: 39.0,
        }),
      ],
      {
        sourceTitle: 'Pokemon Surging Sparks Booster Box',
        productType: 'booster_box',
        language: 'en',
        isSealed: true,
        tcgMarketPrice: 220,
      },
    );
    expect(hangerResult[0]?.filterStatus).toBe('excluded');
    expect(hangerResult[0]?.excludeReason).toBe('Small pack / hanger box listing');
  });
});
