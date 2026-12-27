export interface DeltaResult {
  dollarDelta: number;
  percentDelta: number;
  isCheaper: boolean;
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

  const dollarDelta = Math.round((landedPrice - tcgMarketPrice) * 100) / 100;
  const percentDelta = Math.round(((landedPrice - tcgMarketPrice) / tcgMarketPrice) * 1000) / 10;

  return {
    dollarDelta,
    percentDelta,
    isCheaper: dollarDelta < 0,
  };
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
