import type { ProductLanguage, ProductType } from '../types.js';
import type { MappingFieldKey, ProductMappingPatch } from './types.js';

const VALID_PRODUCT_TYPES = new Set<ProductType>([
  'booster_box',
  'collector_booster_box',
  'set_booster_box',
  'draft_booster_box',
  'play_booster_box',
  'bundle',
  'commander_deck',
  'single_pack',
  'case',
  'etb',
  'unknown',
]);

const VALID_LANGUAGES = new Set<ProductLanguage>([
  'en',
  'ja',
  'ko',
  'zh',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'ru',
]);

const VALID_RESET_FIELDS = new Set<MappingFieldKey>([
  'upc',
  'asin',
  'manapool_id',
  'product_type',
  'language',
  'verified_urls',
  'verified_urls.ebay',
  'verified_urls.bestbuy',
  'verified_urls.walmart',
  'verified_urls.amazon',
  'verified_urls.lgs',
]);

const ASIN_RE = /^[A-Z0-9]{10}$/;

export interface FieldValidationResult<T> {
  ok: true;
  value: T;
}

export interface FieldValidationError {
  ok: false;
  error: string;
}

export type ValidationOutcome<T> = FieldValidationResult<T> | FieldValidationError;

/**
 * Validates GS1 mod-10 check digit for UPC-A (12), EAN-13 (13), or GTIN-14 (14).
 * Always preserves leading zeros by returning a string.
 */
export function validateGtin(raw: string): ValidationOutcome<string> {
  const normalized = raw.replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(normalized)) {
    return { ok: false, error: 'UPC/GTIN must contain digits only.' };
  }
  if (normalized.length !== 12 && normalized.length !== 13 && normalized.length !== 14) {
    return {
      ok: false,
      error: 'UPC/GTIN must be 12 (UPC-A), 13 (EAN-13), or 14 (GTIN-14) digits.',
    };
  }

  const digits = normalized.split('').map((ch) => Number.parseInt(ch, 10));
  const checkDigit = digits[digits.length - 1]!;
  let sum = 0;
  // Starting from the rightmost payload digit, alternate weights 3 and 1.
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

export function validateAsin(raw: string): ValidationOutcome<string> {
  const normalized = raw.trim().toUpperCase();
  if (!ASIN_RE.test(normalized)) {
    return { ok: false, error: 'ASIN must be exactly 10 alphanumeric characters.' };
  }
  return { ok: true, value: normalized };
}

export function validateHttpUrl(raw: string): ValidationOutcome<string> {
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

export type PatchValidationResult =
  | { ok: true; patch: ProductMappingPatch }
  | { ok: false; message: string; fieldErrors: Record<string, string> };

export function validateMappingPatch(body: unknown): PatchValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      ok: false,
      message: 'Request body must be a JSON object.',
      fieldErrors: { body: 'Request body must be a JSON object.' },
    };
  }

  const raw = body as Record<string, unknown>;
  const patch: ProductMappingPatch = {};
  const fieldErrors: Record<string, string> = {};

  if ('upc' in raw && raw.upc !== undefined) {
    if (raw.upc === null || (typeof raw.upc === 'string' && raw.upc.trim() === '')) {
      patch.upc = null;
    } else if (typeof raw.upc === 'string') {
      const result = validateGtin(raw.upc);
      if (!result.ok) {
        fieldErrors.upc = result.error;
      } else {
        patch.upc = result.value;
      }
    } else {
      fieldErrors.upc = 'UPC/GTIN must be a string or null.';
    }
  }

  if ('asin' in raw && raw.asin !== undefined) {
    if (raw.asin === null || (typeof raw.asin === 'string' && raw.asin.trim() === '')) {
      patch.asin = null;
    } else if (typeof raw.asin === 'string') {
      const result = validateAsin(raw.asin);
      if (!result.ok) {
        fieldErrors.asin = result.error;
      } else {
        patch.asin = result.value;
      }
    } else {
      fieldErrors.asin = 'ASIN must be a string or null.';
    }
  }

  const rawManapoolId = 'manapoolId' in raw ? raw.manapoolId : raw.manapool_id;
  if (rawManapoolId !== undefined) {
    if (
      rawManapoolId === null ||
      (typeof rawManapoolId === 'string' && rawManapoolId.trim() === '')
    ) {
      patch.manapoolId = null;
    } else if (typeof rawManapoolId === 'string') {
      const trimmed = rawManapoolId.trim();
      if (trimmed.length > 128) {
        fieldErrors.manapoolId = 'Mana Pool ID must be 128 characters or fewer.';
      } else {
        patch.manapoolId = trimmed;
      }
    } else {
      fieldErrors.manapoolId = 'Mana Pool ID must be a string or null.';
    }
  }

  const rawProductType = 'productType' in raw ? raw.productType : raw.product_type;
  if (rawProductType !== undefined) {
    if (
      typeof rawProductType === 'string' &&
      VALID_PRODUCT_TYPES.has(rawProductType.trim() as ProductType)
    ) {
      patch.productType = rawProductType.trim() as ProductType;
    } else {
      fieldErrors.productType = 'Select a valid product type.';
    }
  }

  if ('language' in raw && raw.language !== undefined) {
    if (
      typeof raw.language === 'string' &&
      VALID_LANGUAGES.has(raw.language.trim() as ProductLanguage)
    ) {
      patch.language = raw.language.trim() as ProductLanguage;
    } else {
      fieldErrors.language = 'Select a valid language code.';
    }
  }

  const rawUrls = 'verifiedUrls' in raw ? raw.verifiedUrls : raw.verified_urls;
  if (rawUrls !== undefined) {
    if (!rawUrls || typeof rawUrls !== 'object' || Array.isArray(rawUrls)) {
      fieldErrors.verifiedUrls = 'verifiedUrls must be an object.';
    } else {
      const urlsObj = rawUrls as Record<string, unknown>;
      const verifiedUrls: NonNullable<ProductMappingPatch['verifiedUrls']> = {};

      for (const portal of ['ebay', 'bestbuy', 'walmart', 'amazon'] as const) {
        if (!(portal in urlsObj) || urlsObj[portal] === undefined) continue;
        const val = urlsObj[portal];
        if (val === null || (typeof val === 'string' && val.trim() === '')) {
          verifiedUrls[portal] = null;
        } else if (typeof val === 'string') {
          const check = validateHttpUrl(val);
          if (!check.ok) {
            fieldErrors[`verifiedUrls.${portal}`] = check.error;
          } else {
            verifiedUrls[portal] = check.value;
          }
        } else {
          fieldErrors[`verifiedUrls.${portal}`] = `${portal} URL must be a string or null.`;
        }
      }

      if ('lgs' in urlsObj && urlsObj.lgs !== undefined) {
        if (urlsObj.lgs === null) {
          verifiedUrls.lgs = [];
        } else if (Array.isArray(urlsObj.lgs)) {
          const cleaned: string[] = [];
          for (let i = 0; i < urlsObj.lgs.length; i += 1) {
            const entry = urlsObj.lgs[i];
            if (typeof entry !== 'string') {
              fieldErrors['verifiedUrls.lgs'] = 'Each LGS URL must be a string.';
              break;
            }
            const trimmed = entry.trim();
            if (!trimmed) continue;
            const check = validateHttpUrl(trimmed);
            if (!check.ok) {
              fieldErrors['verifiedUrls.lgs'] = `Invalid LGS URL "${trimmed}": ${check.error}`;
              break;
            }
            cleaned.push(check.value);
          }
          if (!fieldErrors['verifiedUrls.lgs']) {
            verifiedUrls.lgs = cleaned;
          }
        } else {
          fieldErrors['verifiedUrls.lgs'] = 'LGS URLs must be an array of URLs.';
        }
      }

      if (Object.keys(verifiedUrls).length > 0) {
        patch.verifiedUrls = verifiedUrls;
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    const firstMsg = Object.values(fieldErrors)[0] ?? 'Invalid mapping fields.';
    return { ok: false, message: firstMsg, fieldErrors };
  }

  return { ok: true, patch };
}

export function validateMappingFieldKey(raw: string): MappingFieldKey | null {
  const normalized = raw.trim().toLowerCase() as MappingFieldKey;
  return VALID_RESET_FIELDS.has(normalized) ? normalized : null;
}
