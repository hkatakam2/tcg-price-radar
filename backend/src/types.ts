export type OfferSource = 'ebay_bin';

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
  mode: 'live' | 'mock';
  env: 'sandbox' | 'production';
  totalReturned: number;
  latencyMs: number;
}

export interface PriceLookupQuery {
  productId: number;
  title: string;
  isSealed?: boolean;
  limit?: number;
  tcgMarketPrice?: number | null;
  outlierThresholdPct?: number;
}

export interface PriceLookupResponse {
  productId: number;
  query: string;
  classification: LookupClassification;
  filteredCount: number;
  offers: Offer[];
  source: SourceMeta;
  fetchedAt: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}
