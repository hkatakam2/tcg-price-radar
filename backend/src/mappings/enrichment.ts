import { validateGtin } from './validation.js';

const LABELED_GTIN_RE = /\b(?:upc|gtin|ean)(?:[-_\s]*(?:12|13|14|a))?\s*[:#]?\s*([\d-]{12,17})\b/i;
const AMAZON_ASIN_RE = /\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?#]|$)/i;
const EBAY_ITEM_ID_RE = /\/itm\/(?:[^/]+\/)?(\d{9,15})(?:[/?#]|$)/i;

/**
 * Extracts a GS1-validated UPC/EAN/GTIN-14 from labeled text (e.g. "UPC: 0195166201856").
 */
export function extractValidGtinFromText(text: string | undefined | null): string | null {
  if (!text) return null;
  const match = text.match(LABELED_GTIN_RE);
  if (!match?.[1]) return null;
  const result = validateGtin(match[1]);
  return result.ok ? result.value : null;
}

/**
 * Checks whether a raw candidate string (such as an API's `gtin` field) is a valid GS1 GTIN.
 */
export function normalizeValidGtin(candidate: string | undefined | null): string | null {
  if (!candidate) return null;
  const result = validateGtin(candidate);
  return result.ok ? result.value : null;
}

/**
 * Extracts a 10-character Amazon ASIN from a product URL.
 */
export function extractAsinFromUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  const match = url.match(AMAZON_ASIN_RE);
  return match?.[1] ? match[1].toUpperCase() : null;
}

/**
 * Normalizes a URL for comparison (lowercased host, no trailing slash, no query/hash).
 */
export function normalizeUrlForMatch(raw: string | undefined | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${host}${pathname}`;
  } catch {
    return null;
  }
}

export function urlsMatch(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  const normA = normalizeUrlForMatch(a);
  const normB = normalizeUrlForMatch(b);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const ebayA = a.match(EBAY_ITEM_ID_RE)?.[1];
  const ebayB = b.match(EBAY_ITEM_ID_RE)?.[1];
  if (ebayA && ebayB && ebayA === ebayB) return true;

  const asinA = extractAsinFromUrl(a);
  const asinB = extractAsinFromUrl(b);
  if (asinA && asinB && asinA === asinB) return true;

  return false;
}
