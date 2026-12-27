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

export interface PriceLookupQuery {
  productId: number;
  title: string;
  isSealed?: boolean;
  limit?: number;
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
