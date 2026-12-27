export interface ProductContext {
  productId: number;
  title: string | null;
  setName: string | null;
  categoryId: number | null;
  categoryName: string | null;
  isSealed: boolean | null;
  rarity: string | null;
  condition: string | null;
  tcgMarketPrice: number | null;
  tcgLowPrice: number | null;
  tcgLowShipping: number | null;
  tcgLastSoldPrice: number | null;
  tcgMedianPrice: number | null;
  tcgHighPrice: number | null;
  sourceUrl: string;
  extractedAt: string;
  warnings: string[];
}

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
  merchantName?: string;
  sourceGroup?: SourceGroup;
  stockStatus?: StockStatus;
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

export type MatchSource = 'auto' | 'upc_resolved' | 'user_verified';

export interface VerifiedUrls {
  ebay?: string | null;
  bestbuy?: string | null;
  walmart?: string | null;
  amazon?: string | null;
  lgs?: string[];
}

export interface ProductMapping {
  tcgplayerId: number;
  categoryId: number | null;
  title: string;
  setName: string | null;
  productType: ProductType;
  isSealed: boolean | null;
  language: ProductLanguage;
  upc: string | null;
  altUpcs: string[];
  quarantinedUpcs?: string[];
  upcZeroHits?: number;
  lastHealedAt?: string | null;
  lastHealReason?: string | null;
  catalogSource?: string | null;
  asin: string | null;
  manapoolId: string | null;
  verifiedUrls: VerifiedUrls;
  verifiedFields: string[];
  matchSource: MatchSource;
  createdAt: string;
  updatedAt: string;
}

export interface ProductMappingPatch {
  upc?: string | null;
  asin?: string | null;
  manapoolId?: string | null;
  productType?: ProductType;
  language?: ProductLanguage;
  verifiedUrls?: {
    ebay?: string | null;
    bestbuy?: string | null;
    walmart?: string | null;
    amazon?: string | null;
    lgs?: string[];
  };
}

export interface StreamMappingResolvedEvent {
  mapping: ProductMapping;
}

export interface StreamMappingHealedEvent {
  mapping: ProductMapping;
  healedField: 'upc';
  badValue: string;
  reason: string;
  healedAt: string;
}

export interface HealedNotice {
  badValue: string;
  reason: string;
  healedAt: string;
}

export interface StreamCompleteEvent {
  productId: number;
  query: string;
  classification: LookupClassification;
  mapping?: ProductMapping | null;
  totalOffers: number;
  totalFiltered: number;
  sources: SourceStatusItem[];
  totalLatencyMs: number;
  fetchedAt: string;
}

export interface AggregatedPricesData {
  productId: number;
  query: string;
  classification: LookupClassification | null;
  mapping?: ProductMapping | null;
  healedNotice?: HealedNotice | null;
  offers: Offer[];
  sources: SourceStatusItem[];
  totalFiltered: number;
  totalLatencyMs: number | null;
  fetchedAt: string;
  isComplete: boolean;
}

export interface PriceLookupResponse {
  productId: number;
  query: string;
  classification: LookupClassification;
  mapping?: ProductMapping | null;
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

export type PricesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'streaming'; data: AggregatedPricesData }
  | { status: 'loaded'; data: AggregatedPricesData }
  | { status: 'error'; code: string; message: string };

export interface SpreadConfig {
  tcgFeePct: number;
  paymentFeePct: number;
  paymentFixedFee: number;
  outboundShipping: number;
  buyerTaxPct: number;
  minSpreadDollars: number;
  minSpreadPct: number;
  outlierThresholdPct: number;
  showNetSpread: boolean;
}

export const DEFAULT_SPREAD_CONFIG: SpreadConfig = {
  tcgFeePct: 10.25,
  paymentFeePct: 2.5,
  paymentFixedFee: 0.3,
  outboundShipping: 8.5,
  buyerTaxPct: 0,
  minSpreadDollars: 10,
  minSpreadPct: 10,
  outlierThresholdPct: 40,
  showNetSpread: false,
};

export interface ExtensionSettings {
  backendUrl: string;
  enableGoogleShopping: boolean;
  spread: SpreadConfig;
}

export const DEFAULT_BACKEND_URL = 'http://localhost:3001';

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  backendUrl: DEFAULT_BACKEND_URL,
  enableGoogleShopping: false,
  spread: { ...DEFAULT_SPREAD_CONFIG },
};

export type PanelState =
  | { status: 'ready'; context: ProductContext; tabId: number; prices: PricesState }
  | { status: 'loading'; tabId: number }
  | { status: 'unsupported'; url?: string }
  | { status: 'error'; message: string; tabId?: number };

export type ExtensionMessage =
  | { type: 'CONTEXT_UPDATED'; payload: ProductContext }
  | { type: 'REQUEST_EXTRACT' }
  | { type: 'REFRESH_PRICES' }
  | { type: 'GET_ACTIVE_STATE' }
  | { type: 'GET_SETTINGS' }
  | {
      type: 'SAVE_SETTINGS';
      payload: Partial<Omit<ExtensionSettings, 'spread'>> & { spread?: Partial<SpreadConfig> };
    }
  | { type: 'GET_MAPPING'; productId: number }
  | { type: 'SAVE_MAPPING'; productId: number; patch: ProductMappingPatch }
  | { type: 'RESET_MAPPING_FIELD'; productId: number; field: string }
  | { type: 'PANEL_STATE_UPDATED'; payload: PanelState };

export interface ExtractResponse {
  ok: boolean;
  payload: ProductContext | null;
}

const MANAGE_PRODUCT_URL_RE = /^https:\/\/store\.tcgplayer\.com\/admin\/product\/manage\/\d+(?:[/?#]|$)/i;

export function isManageProductUrl(url: string | undefined): boolean {
  if (!url) return false;
  return MANAGE_PRODUCT_URL_RE.test(url);
}
