import { DEFAULT_SPREAD_CONFIG, type SpreadConfig } from './types';

export interface DeltaResult {
  dollarDelta: number;
  percentDelta: number;
  isCheaper: boolean;
}

export interface NetSpreadResult {
  sourceLandedWithTax: number;
  tcgPlatformFee: number;
  paymentFee: number;
  outboundShipping: number;
  tcgNetPayout: number;
  netSpread: number;
  netSpreadPct: number;
  isProfitable: boolean;
  meetsTarget: boolean;
}

export interface OutlierEvaluation {
  isOutlier: boolean;
  outlierReason: string | null;
}

function round2(value: number): number {
  return Math.round(value * 100 + Math.sign(value) * 1e-9) / 100;
}

function round1(value: number): number {
  return Math.round(value * 10 + Math.sign(value) * 1e-9) / 10;
}

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

export function sanitizeSpreadConfig(
  input?: Partial<SpreadConfig> | null,
): SpreadConfig {
  return {
    tcgFeePct: clampNumber(input?.tcgFeePct, DEFAULT_SPREAD_CONFIG.tcgFeePct, 0, 50),
    paymentFeePct: clampNumber(input?.paymentFeePct, DEFAULT_SPREAD_CONFIG.paymentFeePct, 0, 20),
    paymentFixedFee: clampNumber(input?.paymentFixedFee, DEFAULT_SPREAD_CONFIG.paymentFixedFee, 0, 20),
    outboundShipping: clampNumber(input?.outboundShipping, DEFAULT_SPREAD_CONFIG.outboundShipping, 0, 200),
    buyerTaxPct: clampNumber(input?.buyerTaxPct, DEFAULT_SPREAD_CONFIG.buyerTaxPct, 0, 25),
    minSpreadDollars: clampNumber(input?.minSpreadDollars, DEFAULT_SPREAD_CONFIG.minSpreadDollars, -1000, 10000),
    minSpreadPct: clampNumber(input?.minSpreadPct, DEFAULT_SPREAD_CONFIG.minSpreadPct, -100, 1000),
    outlierThresholdPct: clampNumber(
      input?.outlierThresholdPct,
      DEFAULT_SPREAD_CONFIG.outlierThresholdPct,
      1,
      99,
    ),
    showNetSpread:
      typeof input?.showNetSpread === 'boolean'
        ? input.showNetSpread
        : DEFAULT_SPREAD_CONFIG.showNetSpread,
  };
}

/**
 * Computes landedPrice - tcgMarketPrice.
 * Negative values mean the external offer is cheaper than TCGplayer Market.
 */
export function computeDelta(
  landedPrice: number,
  tcgMarketPrice: number | null,
): DeltaResult | null {
  if (
    !Number.isFinite(landedPrice) ||
    tcgMarketPrice === null ||
    !Number.isFinite(tcgMarketPrice) ||
    tcgMarketPrice <= 0
  ) {
    return null;
  }

  const dollarDelta = round2(landedPrice - tcgMarketPrice);
  const percentDelta = round1(((landedPrice - tcgMarketPrice) / tcgMarketPrice) * 100);

  return {
    dollarDelta,
    percentDelta,
    isCheaper: dollarDelta < 0,
  };
}

/**
 * Computes estimated net spread:
 *   TCGplayer Net Payout - Source Landed Cost (including optional buyer sales tax).
 */
export function computeNetSpread(
  offerLandedPrice: number,
  tcgReferencePrice: number | null,
  config: SpreadConfig,
): NetSpreadResult | null {
  if (
    !Number.isFinite(offerLandedPrice) ||
    offerLandedPrice < 0 ||
    tcgReferencePrice === null ||
    !Number.isFinite(tcgReferencePrice) ||
    tcgReferencePrice <= 0
  ) {
    return null;
  }

  const safe = sanitizeSpreadConfig(config);
  const sourceLandedWithTax = round2(offerLandedPrice * (1 + safe.buyerTaxPct / 100));
  const tcgPlatformFee = round2(tcgReferencePrice * (safe.tcgFeePct / 100));
  const paymentFee = round2(tcgReferencePrice * (safe.paymentFeePct / 100) + safe.paymentFixedFee);
  const outboundShipping = round2(safe.outboundShipping);
  const tcgNetPayout = round2(tcgReferencePrice - tcgPlatformFee - paymentFee - outboundShipping);
  const netSpread = round2(tcgNetPayout - sourceLandedWithTax);
  const netSpreadPct =
    sourceLandedWithTax > 0 ? round1((netSpread / sourceLandedWithTax) * 100) : 0;

  return {
    sourceLandedWithTax,
    tcgPlatformFee,
    paymentFee,
    outboundShipping,
    tcgNetPayout,
    netSpread,
    netSpreadPct,
    isProfitable: netSpread > 0,
    meetsTarget: netSpread >= safe.minSpreadDollars && netSpreadPct >= safe.minSpreadPct,
  };
}

/**
 * Flags offers priced strictly below `outlierThresholdPct`% of TCGplayer Market.
 * Returns neutral false/null when TCG Market price is missing or zero.
 */
export function evaluateOutlier(
  offerLandedPrice: number,
  tcgMarketPrice: number | null,
  outlierThresholdPct: number,
): OutlierEvaluation {
  if (
    !Number.isFinite(offerLandedPrice) ||
    tcgMarketPrice === null ||
    !Number.isFinite(tcgMarketPrice) ||
    tcgMarketPrice <= 0
  ) {
    return { isOutlier: false, outlierReason: null };
  }

  const threshold = clampNumber(
    outlierThresholdPct,
    DEFAULT_SPREAD_CONFIG.outlierThresholdPct,
    1,
    99,
  );
  if (offerLandedPrice < tcgMarketPrice * (threshold / 100)) {
    const pct = Math.round((offerLandedPrice / tcgMarketPrice) * 100);
    return {
      isOutlier: true,
      outlierReason: `${pct}% of TCG Market (< ${threshold}% threshold)`,
    };
  }

  return { isOutlier: false, outlierReason: null };
}

/**
 * Validates and normalizes a backend base URL (http or https, no trailing slash).
 * Returns null when invalid.
 */
export function normalizeBackendUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}
