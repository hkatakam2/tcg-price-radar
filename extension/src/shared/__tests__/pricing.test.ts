import { describe, expect, it } from 'vitest';
import {
  computeDelta,
  computeNetSpread,
  evaluateOutlier,
  normalizeBackendUrl,
  sanitizeSpreadConfig,
} from '../pricing';
import { DEFAULT_SPREAD_CONFIG } from '../types';

describe('computeDelta', () => {
  it('returns negative delta and isCheaper=true when external landed price is lower', () => {
    const delta = computeDelta(112.99, 130.0);
    expect(delta).toEqual({
      dollarDelta: -17.01,
      percentDelta: -13.1,
      isCheaper: true,
    });
  });

  it('returns positive delta and isCheaper=false when external landed price is higher', () => {
    const delta = computeDelta(140.5, 130.0);
    expect(delta).toEqual({
      dollarDelta: 10.5,
      percentDelta: 8.1,
      isCheaper: false,
    });
  });

  it('returns null when TCGplayer Market price is missing or zero', () => {
    expect(computeDelta(100, null)).toBeNull();
    expect(computeDelta(100, 0)).toBeNull();
    expect(computeDelta(100, -5)).toBeNull();
  });
});

describe('computeNetSpread', () => {
  it('computes net payout, spread, and meetsTarget accurately', () => {
    // TCG Market: $150.00
    // Platform fee (10.25%): $15.38
    // Payment fee (2.5% + $0.30): $3.75 + $0.30 = $4.05
    // Outbound shipping: $8.50
    // Net payout: 150.00 - 15.38 - 4.05 - 8.50 = $122.07
    // Source landed: $100.00 (0% tax) -> netSpread = +$22.07 (+22.1%)
    const result = computeNetSpread(100, 150, DEFAULT_SPREAD_CONFIG);
    expect(result).toEqual({
      sourceLandedWithTax: 100,
      tcgPlatformFee: 15.38,
      paymentFee: 4.05,
      outboundShipping: 8.5,
      tcgNetPayout: 122.07,
      netSpread: 22.07,
      netSpreadPct: 22.1,
      isProfitable: true,
      meetsTarget: true,
    });
  });

  it('returns negative spread when fees and shipping wipe out sticker discount', () => {
    const result = computeNetSpread(125, 150, DEFAULT_SPREAD_CONFIG);
    expect(result?.netSpread).toBe(-2.93);
    expect(result?.isProfitable).toBe(false);
    expect(result?.meetsTarget).toBe(false);
  });

  it('applies buyer sales tax to source landed cost', () => {
    const result = computeNetSpread(100, 150, {
      ...DEFAULT_SPREAD_CONFIG,
      buyerTaxPct: 8.25,
    });
    expect(result?.sourceLandedWithTax).toBe(108.25);
    expect(result?.netSpread).toBe(13.82);
  });

  it('returns null when TCG reference price is missing or zero', () => {
    expect(computeNetSpread(100, null, DEFAULT_SPREAD_CONFIG)).toBeNull();
    expect(computeNetSpread(100, 0, DEFAULT_SPREAD_CONFIG)).toBeNull();
  });

  it('handles zero offer landed price without dividing by zero', () => {
    const result = computeNetSpread(0, 150, DEFAULT_SPREAD_CONFIG);
    expect(result?.netSpreadPct).toBe(0);
    expect(result?.isProfitable).toBe(true);
  });
});

describe('evaluateOutlier', () => {
  it('flags prices strictly below threshold and not at the exact boundary', () => {
    const below = evaluateOutlier(45, 150, 40);
    expect(below.isOutlier).toBe(true);
    expect(below.outlierReason).toContain('30%');

    const exact = evaluateOutlier(60, 150, 40);
    expect(exact).toEqual({ isOutlier: false, outlierReason: null });

    const custom = evaluateOutlier(60, 150, 50);
    expect(custom.isOutlier).toBe(true);
  });

  it('returns neutral false when tcgMarketPrice is missing or zero', () => {
    expect(evaluateOutlier(10, null, 40)).toEqual({ isOutlier: false, outlierReason: null });
    expect(evaluateOutlier(10, 0, 40)).toEqual({ isOutlier: false, outlierReason: null });
  });
});

describe('sanitizeSpreadConfig', () => {
  it('returns defaults for missing input and clamps out-of-range values', () => {
    expect(sanitizeSpreadConfig()).toEqual(DEFAULT_SPREAD_CONFIG);
    const sanitized = sanitizeSpreadConfig({
      tcgFeePct: 999,
      buyerTaxPct: -5,
      outlierThresholdPct: 0,
      paymentFixedFee: Number.NaN,
      showNetSpread: true,
    });
    expect(sanitized.tcgFeePct).toBe(50);
    expect(sanitized.buyerTaxPct).toBe(0);
    expect(sanitized.outlierThresholdPct).toBe(1);
    expect(sanitized.paymentFixedFee).toBe(DEFAULT_SPREAD_CONFIG.paymentFixedFee);
    expect(sanitized.showNetSpread).toBe(true);
  });
});

describe('normalizeBackendUrl', () => {
  it('strips trailing slashes and preserves path prefix', () => {
    expect(normalizeBackendUrl('http://localhost:3001/')).toBe('http://localhost:3001');
    expect(normalizeBackendUrl('https://api.example.com/radar///')).toBe('https://api.example.com/radar');
  });

  it('rejects non-http(s) URLs and malformed input', () => {
    expect(normalizeBackendUrl('')).toBeNull();
    expect(normalizeBackendUrl('ftp://localhost:3001')).toBeNull();
    expect(normalizeBackendUrl('not a url')).toBeNull();
  });
});
