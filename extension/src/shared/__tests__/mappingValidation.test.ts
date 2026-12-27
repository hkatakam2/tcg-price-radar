import { describe, expect, it } from 'vitest';
import { validateAsin, validateGtin, validateHttpUrl } from '../mappingValidation';

describe('extension mappingValidation', () => {
  it('accepts valid UPC-A and EAN-13 preserving leading zeros', () => {
    expect(validateGtin('036000291452')).toEqual({ ok: true, value: '036000291452' });
    expect(validateGtin('0195166201856')).toEqual({ ok: true, value: '0195166201856' });
  });

  it('rejects bad check digits and non-digits', () => {
    expect(validateGtin('036000291459').ok).toBe(false);
    expect(validateGtin('03600029145X').ok).toBe(false);
  });

  it('validates ASIN and HTTP URLs', () => {
    expect(validateAsin('b08xxxxxx1')).toEqual({ ok: true, value: 'B08XXXXXX1' });
    expect(validateAsin('123').ok).toBe(false);
    expect(validateHttpUrl('https://www.bestbuy.com/site/1').ok).toBe(true);
    expect(validateHttpUrl('bad-url').ok).toBe(false);
  });
});
