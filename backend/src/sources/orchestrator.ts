import { isTimeoutError } from '../ebay/auth.js';
import { EbayApiError } from '../ebay/errors.js';
import { applyGuardrails } from '../guardrails/filterPipeline.js';
import {
  evaluateSelfHeal,
  resolveConsensusUpc,
  type UpcObservation,
} from '../mappings/selfHealing.js';
import type { AutoEnrichmentPatch, ProductMapping } from '../mappings/types.js';
import type { Offer, SourceStatusItem } from '../types.js';
import {
  SourceAdapterError,
  type AdapterLookupContext,
  type PriceSourceAdapter,
  type StreamEvent,
} from './types.js';

export interface OrchestratorCallbacks {
  onEnrichment?: (patch: AutoEnrichmentPatch) => Promise<ProductMapping | null>;
  onSelfHeal?: (badUpc: string, reason: string) => Promise<ProductMapping | null>;
  onUpcZeroHit?: () => Promise<ProductMapping | null>;
  onUpcHit?: () => Promise<void>;
}

function classifyError(error: unknown): { code: string; message: string; timedOut: boolean } {
  if (error instanceof SourceAdapterError) {
    return { code: error.code, message: error.message, timedOut: error.timedOut };
  }
  if (error instanceof EbayApiError) {
    return {
      code: error.code,
      message: error.message,
      timedOut: error.code === 'TIMEOUT',
    };
  }
  if (isTimeoutError(error)) {
    return { code: 'TIMEOUT', message: 'Request timed out.', timedOut: true };
  }
  const message = error instanceof Error ? error.message : 'Unexpected upstream error.';
  return { code: 'UPSTREAM_ERROR', message, timedOut: false };
}

export async function runMultiSourceStream(
  adapters: PriceSourceAdapter[],
  ctx: AdapterLookupContext,
  onEvent: (event: StreamEvent) => void,
  externalSignal: AbortSignal,
  onEnrichmentOrCallbacks?:
    | ((patch: AutoEnrichmentPatch) => Promise<ProductMapping | null>)
    | OrchestratorCallbacks,
): Promise<void> {
  const callbacks: OrchestratorCallbacks =
    typeof onEnrichmentOrCallbacks === 'function'
      ? { onEnrichment: onEnrichmentOrCallbacks }
      : (onEnrichmentOrCallbacks ?? {});

  const overallStart = Date.now();
  const statuses: SourceStatusItem[] = new Array(adapters.length);
  const offersBySource = new Map<string, Offer[]>();
  const upcObservations: UpcObservation[] = [];
  const upcCapableUsed = new Set<number>();
  let upcFallbackCount = 0;
  let totalOffers = 0;
  let totalFiltered = 0;
  let latestMapping: ProductMapping | null = ctx.mapping ?? null;

  if (latestMapping && !externalSignal.aborted) {
    onEvent({
      event: 'mapping_resolved',
      data: { mapping: latestMapping },
    });
  }

  const runAdapter = async (
    adapter: PriceSourceAdapter,
    index: number,
    overrideCtx: AdapterLookupContext,
    isHealRetry = false,
  ): Promise<void> => {
    const startedAtMs = Date.now();
    if (!isHealRetry) {
      statuses[index] = {
        source: adapter.id,
        label: adapter.label,
        tier: adapter.tier,
        status: 'loading',
        offerCount: 0,
        filteredCount: 0,
        latencyMs: null,
        message: null,
      };
      onEvent({
        event: 'source_started',
        data: {
          source: adapter.id,
          label: adapter.label,
          tier: adapter.tier,
          startedAt: new Date(startedAtMs).toISOString(),
        },
      });
    }

    const timeoutSignal = AbortSignal.timeout(adapter.timeoutMs);
    const combinedSignal = AbortSignal.any([timeoutSignal, externalSignal]);

    try {
      const result = await adapter.fetchOffers(overrideCtx, combinedSignal);
      if (externalSignal.aborted) return;

      if (!isHealRetry && overrideCtx.mapping?.upc && (adapter.id === 'ebay_bin' || adapter.id === 'google_shopping')) {
        upcCapableUsed.add(index);
        if (result.usedUpcFallback) {
          upcFallbackCount += 1;
        }
      }

      if (result.candidateUpcs && result.candidateUpcs.length > 0) {
        for (const upc of result.candidateUpcs) {
          upcObservations.push({ source: adapter.id, upc });
        }
      }

      if (result.enrichment && callbacks.onEnrichment) {
        try {
          const updatedMapping = await callbacks.onEnrichment(result.enrichment);
          if (updatedMapping) {
            latestMapping = updatedMapping;
          }
        } catch {
          // Best-effort enrichment should never fail the price stream.
        }
      }

      const latencyMs = Date.now() - startedAtMs;
      const evaluated = applyGuardrails(result.offers, {
        sourceTitle: overrideCtx.title,
        productType: overrideCtx.productType,
        language: overrideCtx.language,
        isSealed: overrideCtx.isSealed,
        tcgMarketPrice: overrideCtx.tcgMarketPrice,
        outlierThresholdPct: overrideCtx.outlierThresholdPct,
      }).map((offer) => ({ ...offer, latencyMs }));

      const accepted = evaluated
        .filter((offer) => offer.filterStatus === 'accepted')
        .slice(0, overrideCtx.limit);
      const excluded = evaluated.filter((offer) => offer.filterStatus === 'excluded');
      const offers = [...accepted, ...excluded];

      offersBySource.set(adapter.id, offers);

      statuses[index] = {
        source: adapter.id,
        label: adapter.label,
        tier: adapter.tier,
        status: accepted.length > 0 ? 'loaded' : 'empty',
        offerCount: accepted.length,
        filteredCount: excluded.length,
        latencyMs,
        message: accepted.length > 0 ? null : '0 accepted offers',
        env: result.env,
      };

      onEvent({
        event: 'source_results',
        data: {
          source: adapter.id,
          label: adapter.label,
          tier: adapter.tier,
          offers,
          acceptedCount: accepted.length,
          filteredCount: excluded.length,
          latencyMs,
          fetchedAt: result.fetchedAt,
          env: result.env,
        },
      });
    } catch (error) {
      if (externalSignal.aborted) return;

      const latencyMs = Date.now() - startedAtMs;
      const { code, message, timedOut } = timeoutSignal.aborted
        ? { code: 'TIMEOUT', message: `Timed out waiting for ${adapter.label}.`, timedOut: true }
        : classifyError(error);

      statuses[index] = {
        source: adapter.id,
        label: adapter.label,
        tier: adapter.tier,
        status: timedOut ? 'timeout' : 'error',
        offerCount: 0,
        filteredCount: 0,
        latencyMs,
        message,
      };

      onEvent({
        event: 'source_error',
        data: {
          source: adapter.id,
          label: adapter.label,
          tier: adapter.tier,
          code,
          message,
          latencyMs,
          timedOut,
        },
      });
    }
  };

  const tasks = adapters.map(async (adapter, index) => {
    if (externalSignal.aborted) return;

    const skipReason = adapter.shouldSkip?.(ctx) ?? null;
    if (skipReason) {
      statuses[index] = {
        source: adapter.id,
        label: adapter.label,
        tier: adapter.tier,
        status: 'skipped',
        offerCount: 0,
        filteredCount: 0,
        latencyMs: 0,
        message: skipReason,
      };
      onEvent({
        event: 'source_skipped',
        data: {
          source: adapter.id,
          label: adapter.label,
          tier: adapter.tier,
          reason: skipReason,
          latencyMs: 0,
        },
      });
      return;
    }

    await runAdapter(adapter, index, ctx, false);
  });

  await Promise.allSettled(tasks);
  if (externalSignal.aborted) return;

  // Evaluate automatic self-healing on auto-resolved UPCs.
  const allOffersInitial = Array.from(offersBySource.values()).flat();
  const healDecision = evaluateSelfHeal({
    mapping: latestMapping,
    allOffers: allOffersInitial,
    upcSourceCount: upcCapableUsed.size,
    upcFallbackCount,
  });

  if (healDecision.shouldHeal && healDecision.badUpc && healDecision.reason && callbacks.onSelfHeal) {
    try {
      const healed = await callbacks.onSelfHeal(healDecision.badUpc, healDecision.reason);
      if (healed) {
        latestMapping = healed;
        onEvent({
          event: 'mapping_healed',
          data: {
            mapping: healed,
            healedField: 'upc',
            badValue: healDecision.badUpc,
            reason: healDecision.reason,
            healedAt: healed.lastHealedAt ?? new Date().toISOString(),
          },
        });

        if (healDecision.immediateFallback && !externalSignal.aborted) {
          const retryCtx: AdapterLookupContext = {
            ...ctx,
            mapping: { ...healed, upc: null },
          };
          const retryIndices = Array.from(upcCapableUsed);
          await Promise.allSettled(
            retryIndices.map((idx) => runAdapter(adapters[idx]!, idx, retryCtx, true)),
          );
        }
      }
    } catch {
      // Self-heal persistence failure should not break the stream.
    }
  } else if (healDecision.incrementZeroHits && callbacks.onUpcZeroHit) {
    try {
      const updated = await callbacks.onUpcZeroHit();
      if (updated) latestMapping = updated;
    } catch {
      // Safe to ignore.
    }
  } else if (healDecision.resetZeroHits && callbacks.onUpcHit) {
    try {
      await callbacks.onUpcHit();
    } catch {
      // Safe to ignore.
    }
  }

  // Consensus auto-enrichment (requires 2+ independent valid observations).
  if (callbacks.onEnrichment && upcObservations.length >= 2) {
    const consensus = resolveConsensusUpc(upcObservations, latestMapping?.quarantinedUpcs ?? []);
    if (consensus.primaryUpc || consensus.altUpcs.length > 0) {
      try {
        const updated = await callbacks.onEnrichment({
          upc: consensus.primaryUpc,
          altUpcs: consensus.altUpcs,
        });
        if (updated) latestMapping = updated;
      } catch {
        // Safe to ignore.
      }
    }
  }

  for (const status of statuses) {
    if (!status) continue;
    totalOffers += status.offerCount;
    totalFiltered += status.filteredCount;
  }

  if (externalSignal.aborted) return;

  onEvent({
    event: 'complete',
    data: {
      productId: ctx.productId,
      query: ctx.title,
      classification: {
        productType: ctx.productType,
        language: ctx.language,
        effectiveQuery: ctx.effectiveQuery,
        negativeKeywords: ctx.negativeKeywords,
      },
      mapping: latestMapping,
      totalOffers,
      totalFiltered,
      sources: statuses.filter(Boolean),
      totalLatencyMs: Date.now() - overallStart,
      fetchedAt: new Date().toISOString(),
    },
  });
}
