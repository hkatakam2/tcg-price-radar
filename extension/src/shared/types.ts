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

export type PanelState =
  | { status: 'ready'; context: ProductContext; tabId: number }
  | { status: 'loading'; tabId: number }
  | { status: 'unsupported'; url?: string }
  | { status: 'error'; message: string; tabId?: number };

export type ExtensionMessage =
  | { type: 'CONTEXT_UPDATED'; payload: ProductContext }
  | { type: 'REQUEST_EXTRACT' }
  | { type: 'GET_ACTIVE_STATE' }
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
