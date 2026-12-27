import { describe, expect, it } from 'vitest';
import {
  extractAsinFromUrl,
  extractValidGtinFromText,
  urlsMatch,
} from '../mappings/enrichment.js';
import {
  validateAsin,
  validateGtin,
  validateHttpUrl,
  validateMappingFieldKey,
  validateMappingPatch,
} from '../mappings/validation.js';

describe('mapping validation', () => {
  it('validates UPC-A with leading zero preserved', () => {
    const res = validateGtin('0195166201856');
    // 13-digit EAN-13 with leading zero
    expect(res).toEqual({ ok: true, value: '0195166201856' });

    const upcA = validateGtin('036000291452');
    expect(upcA).toEqual({ ok: true, value: '036000291452' });
  });

  it('rejects invalid UPC/EAN check digit', () => {
    const res = validateGtin('036000291459');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('check digit');
    }
  });

  it('validates GTIN-14 and rejects wrong lengths or non-digits', () => {
    expect(validateGtin('10036000291459').ok).toBe(true);
    expect(validateGtin('12345').ok).toBe(false);
    expect(validateGtin('03600029145A').ok).toBe(false);
  });

  it('validates ASIN format', () => {
    expect(validateAsin('b09234abcd')).toEqual({ ok: true, value: 'B09234ABCD' });
    expect(validateAsin('B09').ok).toBe(false);
    expect(validateAsin('B09234-BCD').ok).toBe(false);
  });

  it('validates HTTP/HTTPS URLs and rejects malformed ones', () => {
    expect(validateHttpUrl('https://www.bestbuy.com/site/123').ok).toBe(true);
    expect(validateHttpUrl('ftp://example.com/item').ok).toBe(false);
    expect(validateHttpUrl('not-a-url').ok).toBe(false);
  });

  it('returns per-field errors in validateMappingPatch', () => {
    const res = validateMappingPatch({
      upc: '036000291459',
      asin: 'bad',
      verifiedUrls: {
        bestbuy: 'not-a-url',
        walmart: 'https://www.walmart.com/ip/123',
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.fieldErrors.upc).toBeDefined();
      expect(res.fieldErrors.asin).toBeDefined();
      expect(res.fieldErrors['verifiedUrls.bestbuy']).toBeDefined();
      expect(res.fieldErrors['verifiedUrls.walmart']).toBeUndefined();
    }
  });

  it('accepts valid reset field keys only', () => {
    expect(validateMappingFieldKey('upc')).toBe('upc');
    expect(validateMappingFieldKey('verified_urls.bestbuy')).toBe('verified_urls.bestbuy');
    expect(validateMappingFieldKey('unknown_field')).toBeNull();
  });

  it('extracts valid GTIN and ASIN from text/URLs and matches eBay/Amazon URLs', () => {
    expect(extractValidGtinFromText('Factory Sealed UPC: 036000291452')).toBe('036000291452');
    expect(extractValidGtinFromText('UPC: 036000291459')).toBeNull();
    expect(extractAsinFromUrl('https://www.amazon.com/dp/B08XXXXXX1?ref=123')).toBe('B08XXXXXX1');
    expect(
      urlsMatch(
        'https://www.ebay.com/itm/123456789012?hash=abc',
        'https://ebay.com/itm/some-slug/123456789012',
      ),
    ).toBe(true);
  });
});
