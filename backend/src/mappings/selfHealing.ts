import type { Offer } from '../types.js';
import { normalizeValidGtin } from './enrichment.js';
import type { ProductMapping } from './types.js';

export interface UpcObservation {
  source: string;
  upc: string;
}

export interface ConsensusUpcResult {
  primaryUpc: string | null;
  altUpcs: string[];
}

/**
 * Only promotes a GS1-valid UPC when 2+ independent observations agree on it.
 * Ignores any UPC that has already been quarantined.
 */
export function resolveConsensusUpc(
  observations: UpcObservation[],
  quarantinedUpcs: string[] = [],
  minVotes = 2,
): ConsensusUpcResult {
  const quarantined = new Set(quarantinedUpcs);
  const counts = new Map<string, number>();

  for (const obs of observations) {
    const valid = normalizeValidGtin(obs.upc);
    if (!valid || quarantined.has(valid)) continue;
    counts.set(valid, (counts.get(valid) ?? 0) + 1);
  }

  const qualifying = Array.from(counts.entries())
    .filter(([, count]) => count >= minVotes)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([upc]) => upc);

  return {
    primaryUpc: qualifying[0] ?? null,
    altUpcs: qualifying.slice(1),
  };
}

export interface SelfHealInput {
  mapping: ProductMapping | null;
  allOffers: Offer[];
  upcSourceCount: number;
  upcFallbackCount: number;
  zeroHitThreshold?: number;
}

export interface SelfHealDecision {
  shouldHeal: boolean;
  immediateFallback: boolean;
  incrementZeroHits: boolean;
  resetZeroHits: boolean;
  badUpc: string | null;
  reason: string | null;
}

/**
 * Decides whether an auto-resolved (non-user-verified) UPC should be quarantined.
 * User-verified UPCs are strictly protected and never auto-healed.
 */
export function evaluateSelfHeal(input: SelfHealInput): SelfHealDecision {
  const { mapping, allOffers, upcSourceCount, upcFallbackCount } = input;
  const zeroHitThreshold = input.zeroHitThreshold ?? 2;

  const noOp: SelfHealDecision = {
    shouldHeal: false,
    immediateFallback: false,
    incrementZeroHits: false,
    resetZeroHits: false,
    badUpc: null,
    reason: null,
  };

  if (!mapping?.upc) return noOp;
  if (mapping.verifiedFields.includes('upc')) return noOp;

  const upcOffers = allOffers.filter((offer) => offer.matchConfidence === 'upc');
  const acceptedCleanUpcOffers = upcOffers.filter(
    (offer) => offer.filterStatus === 'accepted' && !offer.isOutlier,
  );

  // Condition A: Every UPC-matched listing is excluded or an outlier (wrong SKU barcode).
  if (upcOffers.length > 0 && acceptedCleanUpcOffers.length === 0) {
    return {
      shouldHeal: true,
      immediateFallback: true,
      incrementZeroHits: false,
      resetZeroHits: false,
      badUpc: mapping.upc,
      reason: `Auto-resolved UPC ${mapping.upc} returned only outlier or wrong-SKU listings`,
    };
  }

  // Condition B: Every UPC-capable adapter got 0 hits and fell back to title search.
  if (upcSourceCount > 0 && upcFallbackCount === upcSourceCount) {
    if (mapping.upcZeroHits + 1 >= zeroHitThreshold) {
      return {
        shouldHeal: true,
        immediateFallback: false,
        incrementZeroHits: false,
        resetZeroHits: false,
        badUpc: mapping.upc,
        reason: `Auto-resolved UPC ${mapping.upc} repeatedly returned 0 listings`,
      };
    }
    return {
      ...noOp,
      incrementZeroHits: true,
    };
  }

  if (acceptedCleanUpcOffers.length > 0 && mapping.upcZeroHits > 0) {
    return {
      ...noOp,
      resetZeroHits: true,
    };
  }

  return noOp;
}
