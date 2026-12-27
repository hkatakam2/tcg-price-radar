export type OfferSource = 'ebay_bin' | 'manapool' | 'google_shopping';

export type SourceGroup = 'marketplace' | 'big_box' | 'lgs';

export type StockStatus = 'in_stock' | 'out_of_stock' | 'unknown';

export type SourceStatusValue =
  | 'loading'
  | 'loaded'
  | 'empty'
  | 'error'
  | 'timeout'
  | 'skipped';

export type ProductType =
  | 'booster_box'
  | 'collector_booster_box'
  | 'set_booster_box'
  | 'draft_booster_box'
  | 'play_booster_box'
  | 'bundle'
  | 'commander_deck'
  | 'single_pack'
  | 'case'
  | 'etb'
  | 'unknown';

export type ProductLanguage =
  | 'en'
  | 'ja'
  | 'ko'
  | 'zh'
  | 'de'
  | 'fr'
  | 'es'
  | 'it'
  | 'pt'
  | 'ru';

export type OfferFilterStatus = 'accepted' | 'excluded';

export interface Offer {
  source: OfferSource;
  sourceLabel: string;
  merchantName: string;
  sourceGroup: SourceGroup;
  stockStatus: StockStatus;
  latencyMs?: number;
  itemId: string;
  title: string;
  itemPrice: number;
  shippingPrice: number | null;
  shippingUnknown: boolean;
  landedPrice: number;
  currency: string;
  inStock: boolean;
  condition: string;
  url: string;
  matchConfidence: 'title' | 'catalog' | 'upc' | 'verified';
  fetchedAt: string;
  isOutlier: boolean;
  outlierReason: string | null;
  filterStatus: OfferFilterStatus;
  excludeReason: string | null;
}

export interface LookupClassification {
  productType: ProductType;
  language: ProductLanguage;
  effectiveQuery: string;
  negativeKeywords: string[];
}

export interface SourceMeta {
  id: OfferSource;
  label: string;
  env: 'sandbox' | 'production';
  totalReturned: number;
  latencyMs: number;
}

export interface SourceStatusItem {
  source: OfferSource;
  label: string;
  tier: 1 | 2;
  status: SourceStatusValue;
  offerCount: number;
  filteredCount: number;
  latencyMs: number | null;
  message: string | null;
  env?: 'sandbox' | 'production';
}

export interface StreamSourceStartedEvent {
  source: OfferSource;
  label: string;
  tier: 1 | 2;
  startedAt: string;
}

export interface StreamSourceResultsEvent {
  source: OfferSource;
  label: string;
  tier: 1 | 2;
  offers: Offer[];
  acceptedCount: number;
  filteredCount: number;
  latencyMs: number;
  fetchedAt: string;
  env?: 'sandbox' | 'production';
}

export interface StreamSourceSkippedEvent {
  source: OfferSource;
  label: string;
  tier: 1 | 2;
  reason: string;
  latencyMs: number;
}

export interface StreamSourceErrorEvent {
  source: OfferSource;
  label: string;
  tier: 1 | 2;
  code: string;
  message: string;
  latencyMs: number;
  timedOut: boolean;
}

import type {
  MatchSource,
  ProductMapping,
  SelfHealEvent,
  VerifiedUrls,
} from './mappings/types.js';
export type { MatchSource, ProductMapping, SelfHealEvent, VerifiedUrls };

export interface StreamMappingResolvedEvent {
  mapping: ProductMapping;
}

export type StreamMappingHealedEvent = SelfHealEvent;

export interface StreamCompleteEvent {
  productId: number;
  query: string;
  classification: LookupClassification;
  mapping: ProductMapping | null;
  totalOffers: number;
  totalFiltered: number;
  sources: SourceStatusItem[];
  totalLatencyMs: number;
  fetchedAt: string;
}

export interface PriceLookupQuery {
  productId: number;
  title: string;
  categoryId?: number | null;
  isSealed?: boolean;
  includeGoogleShopping?: boolean;
  limit?: number;
  tcgMarketPrice?: number | null;
  outlierThresholdPct?: number;
}

export interface PriceLookupResponse {
  productId: number;
  query: string;
  classification: LookupClassification;
  mapping: ProductMapping | null;
  filteredCount: number;
  offers: Offer[];
  source: SourceMeta;
  fetchedAt: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string>;
  };
}
