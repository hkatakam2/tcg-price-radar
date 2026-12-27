import type { AutoEnrichmentPatch, ProductMapping } from '../mappings/types.js';
import type {
  Offer,
  OfferSource,
  ProductLanguage,
  ProductType,
  StreamCompleteEvent,
  StreamMappingHealedEvent,
  StreamMappingResolvedEvent,
  StreamSourceErrorEvent,
  StreamSourceResultsEvent,
  StreamSourceSkippedEvent,
  StreamSourceStartedEvent,
} from '../types.js';

export interface AdapterLookupContext {
  productId: number;
  title: string;
  categoryId: number | null;
  isSealed?: boolean;
  includeGoogleShopping: boolean;
  limit: number;
  productType: ProductType;
  language: ProductLanguage;
  effectiveQuery: string;
  negativeKeywords: string[];
  tcgMarketPrice: number | null;
  outlierThresholdPct?: number;
  mapping?: ProductMapping | null;
}

export interface AdapterFetchResult {
  offers: Offer[];
  fetchedAt: string;
  env?: 'sandbox' | 'production';
  enrichment?: AutoEnrichmentPatch;
  candidateUpcs?: string[];
  usedUpcFallback?: boolean;
}

export interface PriceSourceAdapter {
  readonly id: OfferSource;
  readonly label: string;
  readonly tier: 1 | 2;
  readonly timeoutMs: number;
  shouldSkip?(ctx: AdapterLookupContext): string | null;
  fetchOffers(ctx: AdapterLookupContext, signal: AbortSignal): Promise<AdapterFetchResult>;
}

export class SourceAdapterError extends Error {
  readonly code: string;
  readonly timedOut: boolean;
  readonly retryable: boolean;

  constructor(
    code: string,
    message: string,
    options: { timedOut?: boolean; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'SourceAdapterError';
    this.code = code;
    this.timedOut = options.timedOut ?? false;
    this.retryable = options.retryable ?? false;
  }
}

export type StreamEvent =
  | { event: 'mapping_resolved'; data: StreamMappingResolvedEvent }
  | { event: 'mapping_healed'; data: StreamMappingHealedEvent }
  | { event: 'source_started'; data: StreamSourceStartedEvent }
  | { event: 'source_results'; data: StreamSourceResultsEvent }
  | { event: 'source_skipped'; data: StreamSourceSkippedEvent }
  | { event: 'source_error'; data: StreamSourceErrorEvent }
  | { event: 'complete'; data: StreamCompleteEvent };
