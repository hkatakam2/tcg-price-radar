// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  extractProductContextFromDocument,
  extractShippingPrice,
  parseCurrency,
  parseManageProductUrl,
} from '../parser';

function makeDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

const SEALED_SCREENSHOT_HTML = `
<!doctype html>
<html>
  <head><title>Manage Product - TCGplayer</title></head>
  <body>
    <header><h1>Add a Product or Manage Your Inventory</h1></header>
    <div class="layout">
      <aside class="left-col">
        <a class="btn">TCGplayer Live Prices</a>
        <table class="price-summary">
          <thead>
            <tr><th>Low</th><th>Median</th><th>High</th></tr>
          </thead>
          <tbody>
            <tr><td>$29.98</td><td>$55.74</td><td>$99.99</td></tr>
          </tbody>
        </table>
        <section class="product-info">
          <h3>Product Info</h3>
          <div>
            <strong>Set Name</strong>
            <div>Foundations</div>
          </div>
          <div>
            <strong>Description</strong>
            <div>The best time for your community's first Magic game is now.</div>
          </div>
        </section>
      </aside>
      <main class="right-col">
        <section>
          <h3>Listings with photos for Magic: The Gathering Foundations - Beginner Box</h3>
          <table>
            <thead><tr><th>Title</th><th>Condition</th><th>Price</th><th>Quantity</th></tr></thead>
            <tbody><tr><td colspan="4">No listings with photos found.</td></tr></tbody>
          </table>
        </section>
        <section>
          <h3>Magic: The Gathering Foundations - Beginner Box - Add your prices and quantities below</h3>
          <table>
            <thead>
              <tr>
                <th>Condition</th>
                <th>TCG Lowest Listing</th>
                <th>TCG Last Sold Listing</th>
                <th>TCG Market Price</th>
                <th>TCG Marketplace Price</th>
                <th>Total Qty.</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Unopened</td>
                <td>
                  <div>$29.98</div>
                  <div>+ Shipping: $0.00</div>
                </td>
                <td>
                  <div>$57.70</div>
                  <div>+ Shipping: $0.00</div>
                </td>
                <td>$53.08</td>
                <td>$ <input value="56.80" /> Shipping: $0.00</td>
                <td><input value="5" /></td>
              </tr>
            </tbody>
          </table>
        </section>
      </main>
    </div>
  </body>
</html>
`;

describe('parseCurrency & extractShippingPrice', () => {
  it('parses valid currency formats', () => {
    expect(parseCurrency('$53.08')).toBe(53.08);
    expect(parseCurrency('$1,299.99')).toBe(1299.99);
    expect(parseCurrency(' 42 ')).toBe(42);
    expect(parseCurrency('0.00')).toBe(0);
  });

  it('returns null for missing or placeholder values', () => {
    expect(parseCurrency('')).toBeNull();
    expect(parseCurrency('—')).toBeNull();
    expect(parseCurrency('-')).toBeNull();
    expect(parseCurrency('N/A')).toBeNull();
    expect(parseCurrency('invalid')).toBeNull();
    expect(parseCurrency(null)).toBeNull();
  });

  it('extracts shipping cost from table cell text', () => {
    expect(extractShippingPrice('$29.98 + Shipping: $0.00')).toBe(0);
    expect(extractShippingPrice('$110.00 + Shipping: $5.99')).toBe(5.99);
    expect(extractShippingPrice('$120.00 Free Shipping')).toBe(0);
    expect(extractShippingPrice('$29.98')).toBeNull();
  });
});

describe('parseManageProductUrl', () => {
  it('extracts productId and query parameters', () => {
    const parsed = parseManageProductUrl(
      'https://store.tcgplayer.com/admin/product/manage/238746?OnlyMyInventory=true&CategoryId=1&SetNameId=0&Rarity=0&IsSealed=true&DidSearch=true'
    );
    expect(parsed).toEqual({
      productId: 238746,
      categoryId: 1,
      categoryName: 'Magic: The Gathering',
      isSealed: true,
      setNameId: 0,
      rarity: null,
    });
  });

  it('returns null for non-Manage-Product URLs', () => {
    expect(parseManageProductUrl('https://store.tcgplayer.com/admin/orders')).toBeNull();
    expect(parseManageProductUrl('https://www.tcgplayer.com/product/238746/foo')).toBeNull();
    expect(parseManageProductUrl('not-a-url')).toBeNull();
  });
});

describe('extractProductContextFromDocument', () => {
  it('extracts full context matching the TCGplayer Manage Product screenshot', () => {
    const doc = makeDoc(SEALED_SCREENSHOT_HTML);
    const url =
      'https://store.tcgplayer.com/admin/product/manage/238746?OnlyMyInventory=true&CategoryId=1&SetNameId=0&Rarity=0&IsSealed=true&DidSearch=true';
    const now = new Date('2026-12-26T15:00:00.000Z');

    const ctx = extractProductContextFromDocument(doc, url, now);
    expect(ctx).not.toBeNull();
    expect(ctx).toEqual({
      productId: 238746,
      title: 'Magic: The Gathering Foundations - Beginner Box',
      setName: 'Foundations',
      categoryId: 1,
      categoryName: 'Magic: The Gathering',
      isSealed: true,
      rarity: null,
      condition: 'Unopened',
      tcgMarketPrice: 53.08,
      tcgLowPrice: 29.98,
      tcgLowShipping: 0,
      tcgLastSoldPrice: 57.7,
      tcgMedianPrice: 55.74,
      tcgHighPrice: 99.99,
      sourceUrl: url,
      extractedAt: '2026-12-26T15:00:00.000Z',
      warnings: [],
    });
  });

  it('infers isSealed=true from Unopened condition when query param is absent', () => {
    const doc = makeDoc(SEALED_SCREENSHOT_HTML);
    const ctx = extractProductContextFromDocument(
      doc,
      'https://store.tcgplayer.com/admin/product/manage/238746'
    );
    expect(ctx?.isSealed).toBe(true);
    expect(ctx?.categoryId).toBeNull();
  });

  it('infers isSealed=false for singles with Near Mint condition when query param is absent', () => {
    const singleHtml = `
      <html>
        <body>
          <h3>Black Lotus - Add your prices and quantities below</h3>
          <dl><dt>Set Name</dt><dd>Alpha</dd><dt>Rarity</dt><dd>Rare</dd></dl>
          <table>
            <thead>
              <tr><th>Condition</th><th>TCG Lowest Listing</th><th>TCG Last Sold Listing</th><th>TCG Market Price</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>Lightly Played</td>
                <td>$12,000.00 + Shipping: $15.00</td>
                <td>$11,500.00</td>
                <td>$11,800.00</td>
              </tr>
              <tr>
                <td>Near Mint</td>
                <td>$25,000.00 + Shipping: $0.00</td>
                <td>$24,500.00</td>
                <td>$24,999.99</td>
              </tr>
            </tbody>
          </table>
        </body>
      </html>
    `;
    const ctx = extractProductContextFromDocument(
      makeDoc(singleHtml),
      'https://store.tcgplayer.com/admin/product/manage/1042'
    );
    expect(ctx?.isSealed).toBe(false);
    expect(ctx?.condition).toBe('Near Mint');
    expect(ctx?.tcgMarketPrice).toBe(24999.99);
    expect(ctx?.tcgLowPrice).toBe(25000);
    expect(ctx?.tcgLowShipping).toBe(0);
    expect(ctx?.setName).toBe('Alpha');
    expect(ctx?.rarity).toBe('Rare');
  });

  it('degrades gracefully with warnings when fields are missing or N/A', () => {
    const emptyHtml = `
      <html>
        <body>
          <h1>Add a Product or Manage Your Inventory</h1>
          <table>
            <thead>
              <tr><th>Condition</th><th>TCG Lowest Listing</th><th>TCG Market Price</th></tr>
            </thead>
            <tbody>
              <tr><td>Unopened</td><td>—</td><td>N/A</td></tr>
            </tbody>
          </table>
        </body>
      </html>
    `;
    const ctx = extractProductContextFromDocument(
      makeDoc(emptyHtml),
      'https://store.tcgplayer.com/admin/product/manage/999999'
    );
    expect(ctx).not.toBeNull();
    expect(ctx?.title).toBeNull();
    expect(ctx?.tcgMarketPrice).toBeNull();
    expect(ctx?.tcgLowPrice).toBeNull();
    expect(ctx?.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it('returns null for unsupported URLs', () => {
    const doc = makeDoc(SEALED_SCREENSHOT_HTML);
    expect(
      extractProductContextFromDocument(doc, 'https://store.tcgplayer.com/admin/inventory')
    ).toBeNull();
  });
});
