import type { ProductLanguage, ProductType } from '../types.js';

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
  asin: string | null;
  manapoolId: string | null;
  verifiedUrls: VerifiedUrls;
  verifiedFields: string[];
  matchSource: MatchSource;
  createdAt: string;
  updatedAt: string;
}

export interface BaselineMappingInput {
  tcgplayerId: number;
  title: string;
  categoryId?: number | null;
  setName?: string | null;
  productType?: ProductType;
  isSealed?: boolean | null;
  language?: ProductLanguage;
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

export interface AutoEnrichmentPatch {
  upc?: string | null;
  asin?: string | null;
  manapoolId?: string | null;
}

export type MappingFieldKey =
  | 'upc'
  | 'asin'
  | 'manapool_id'
  | 'product_type'
  | 'language'
  | 'verified_urls'
  | 'verified_urls.ebay'
  | 'verified_urls.bestbuy'
  | 'verified_urls.walmart'
  | 'verified_urls.amazon'
  | 'verified_urls.lgs';

export interface MappingAuditEntry {
  id?: number;
  tcgplayerId: number;
  action: 'user_override' | 'reset_field' | 'auto_enrich';
  changedFields: Record<string, unknown>;
  previousValues: Record<string, unknown> | null;
  createdAt: string;
}
