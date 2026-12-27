const ASIN_RE = /^[A-Z0-9]{10}$/;

export interface FieldCheck<T = string> {
  ok: boolean;
  value?: T;
  error?: string;
}

/**
 * Mirrors backend GS1 mod-10 check-digit validation for instant inline UI feedback.
 * Preserves leading zeros by keeping UPC/GTIN values as strings.
 */
export function validateGtin(raw: string): FieldCheck<string> {
  const normalized = raw.replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(normalized)) {
    return { ok: false, error: 'UPC/GTIN must contain digits only.' };
  }
  if (normalized.length !== 12 && normalized.length !== 13 && normalized.length !== 14) {
    return {
      ok: false,
      error: 'Must be 12 (UPC-A), 13 (EAN-13), or 14 (GTIN-14) digits.',
    };
  }
  const digits = normalized.split('').map((ch) => Number.parseInt(ch, 10));
  const checkDigit = digits[digits.length - 1]!;
  let sum = 0;
  for (let i = digits.length - 2, pos = 0; i >= 0; i -= 1, pos += 1) {
    sum += digits[i]! * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  if (checkDigit !== expected) {
    return {
      ok: false,
      error: `Invalid UPC/EAN check digit (expected ${expected}, got ${checkDigit}).`,
    };
  }
  return { ok: true, value: normalized };
}

export function validateAsin(raw: string): FieldCheck<string> {
  const normalized = raw.trim().toUpperCase();
  if (!ASIN_RE.test(normalized)) {
    return { ok: false, error: 'ASIN must be exactly 10 alphanumeric characters.' };
  }
  return { ok: true, value: normalized };
}

export function validateHttpUrl(raw: string): FieldCheck<string> {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'URL must start with http:// or https://.' };
  }
  if (!parsed.hostname) {
    return { ok: false, error: 'URL must include a valid hostname.' };
  }
  return { ok: true, value: parsed.toString() };
}
