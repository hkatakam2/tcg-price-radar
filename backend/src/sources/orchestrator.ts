import { isTimeoutError } from '../ebay/auth.js';
import { EbayApiError } from '../ebay/errors.js';
import { applyGuardrails } from '../guardrails/filterPipeline.js';
import type { AutoEnrichmentPatch, ProductMapping } from '../mappings/types.js';
import type { SourceStatusItem } from '../types.js';
import {
  SourceAdapterError,
  type AdapterLookupContext,
  type PriceSourceAdapter,
  type StreamEvent,
} from './types.js';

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
  onEnrichment?: (patch: AutoEnrichmentPatch) => Promise<ProductMapping | null>,
): Promise<void> {
  const overallStart = Date.now();
  const statuses: SourceStatusItem[] = new Array(adapters.length);
  let totalOffers = 0;
  let totalFiltered = 0;
  let latestMapping: ProductMapping | null = ctx.mapping ?? null;

  if (latestMapping && !externalSignal.aborted) {
    onEvent({
      event: 'mapping_resolved',
      data: { mapping: latestMapping },
    });
  }

  const tasks = adapters.map(async (adapter, index) => {
    if (externalSignal.aborted) {
      return;
    }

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

    const startedAtMs = Date.now();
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

    const timeoutSignal = AbortSignal.timeout(adapter.timeoutMs);
    const combinedSignal = AbortSignal.any([timeoutSignal, externalSignal]);

    try {
      const result = await adapter.fetchOffers(ctx, combinedSignal);
      if (externalSignal.aborted) return;

      if (result.enrichment && onEnrichment) {
        try {
          const updatedMapping = await onEnrichment(result.enrichment);
          if (updatedMapping) {
            latestMapping = updatedMapping;
          }
        } catch {
          // Best-effort enrichment should never fail the price stream.
        }
      }

      const latencyMs = Date.now() - startedAtMs;
      const evaluated = applyGuardrails(result.offers, {
        sourceTitle: ctx.title,
        productType: ctx.productType,
        language: ctx.language,
        isSealed: ctx.isSealed,
        tcgMarketPrice: ctx.tcgMarketPrice,
        outlierThresholdPct: ctx.outlierThresholdPct,
      }).map((offer) => ({ ...offer, latencyMs }));

      const accepted = evaluated
        .filter((offer) => offer.filterStatus === 'accepted')
        .slice(0, ctx.limit);
      const excluded = evaluated.filter((offer) => offer.filterStatus === 'excluded');
      const offers = [...accepted, ...excluded];

      totalOffers += accepted.length;
      totalFiltered += excluded.length;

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
  });

  await Promise.allSettled(tasks);

  if (externalSignal.aborted) {
    return;
  }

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
