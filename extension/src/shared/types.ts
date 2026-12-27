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

export type OfferSource = 'ebay_bin';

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
}

export interface SourceMeta {
  id: OfferSource;
  label: string;
  mode: 'live' | 'mock';
  env: 'sandbox' | 'production';
  totalReturned: number;
  latencyMs: number;
}

export interface PriceLookupResponse {
  productId: number;
  query: string;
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

export type PricesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'loaded'; data: PriceLookupResponse }
  | { status: 'error'; code: string; message: string };

export interface ExtensionSettings {
  backendUrl: string;
}

export const DEFAULT_BACKEND_URL = 'http://localhost:3001';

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
  | { type: 'SAVE_SETTINGS'; payload: ExtensionSettings }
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
