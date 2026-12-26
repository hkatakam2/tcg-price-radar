import type { ProductContext } from '../shared/types';

const CATEGORY_NAMES: Record<number, string> = {
  1: 'Magic: The Gathering',
  2: 'Yu-Gi-Oh!',
  3: 'Pokémon',
  24: 'Flesh and Blood',
  68: 'One Piece Card Game',
  71: 'Disney Lorcana',
  85: 'Star Wars: Unlimited',
};

const SEALED_TITLE_KEYWORDS = [
  'booster box',
  'beginner box',
  'collector box',
  'collector booster',
  'play booster',
  'set booster',
  'draft booster',
  'bundle',
  'elite trainer box',
  'etb',
  'prerelease',
  'commander deck',
  'starter deck',
  'theme deck',
  'structure deck',
  'case',
  'sealed',
  'tin',
  'display',
  'fat pack',
  'gift bundle',
  'blister',
  'booster pack',
];

const IGNORED_HEADINGS = new Set([
  'add a product or manage your inventory',
  'product info',
  'tcgplayer live prices',
  'inventory',
]);

export interface ParsedManageUrl {
  productId: number;
  categoryId: number | null;
  categoryName: string | null;
  isSealed: boolean | null;
  setNameId: number | null;
  rarity: string | null;
}

function normalizeWhitespace(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

export function parseCurrency(raw: string | null | undefined): number | null {
  const cleaned = normalizeWhitespace(raw);
  if (!cleaned) return null;
  if (/^(?:—|–|-|n\/a|none|null)$/i.test(cleaned)) return null;

  const withoutSymbols = cleaned.replace(/[$,]/g, '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(withoutSymbols)) return null;

  const parsed = Number.parseFloat(withoutSymbols);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export function extractFirstPrice(text: string | null | undefined): number | null {
  const normalized = normalizeWhitespace(text);
  if (!normalized) return null;
  const match = normalized.match(/\$\s*([\d,]+(?:\.\d{1,2})?)/);
  if (!match?.[1]) return null;
  return parseCurrency(match[1]);
}

export function extractShippingPrice(text: string | null | undefined): number | null {
  const normalized = normalizeWhitespace(text);
  if (!normalized) return null;
  if (/free\s+shipping/i.test(normalized)) return 0;

  const match = normalized.match(/shipping:\s*\$?\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!match?.[1]) return null;
  return parseCurrency(match[1]);
}

function getQueryParamCaseInsensitive(params: URLSearchParams, targetKey: string): string | null {
  const lower = targetKey.toLowerCase();
  for (const [key, value] of params.entries()) {
    if (key.toLowerCase() === lower) {
      return value;
    }
  }
  return null;
}

function parseIntParam(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) ? num : null;
}

function parseBooleanParam(raw: string | null): boolean | null {
  if (raw === null) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === 'true' || lower === '1') return true;
  if (lower === 'false' || lower === '0') return false;
  return null;
}

export function parseManageProductUrl(urlString: string): ParsedManageUrl | null {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return null;
  }

  const match = url.pathname.match(/\/admin\/product\/manage\/(\d+)(?:\/|$)/i);
  if (!match?.[1]) return null;

  const productId = Number.parseInt(match[1], 10);
  if (!Number.isFinite(productId) || productId <= 0) return null;

  const categoryId = parseIntParam(getQueryParamCaseInsensitive(url.searchParams, 'CategoryId'));
  const isSealed = parseBooleanParam(getQueryParamCaseInsensitive(url.searchParams, 'IsSealed'));
  const setNameId = parseIntParam(getQueryParamCaseInsensitive(url.searchParams, 'SetNameId'));

  const rawRarity = getQueryParamCaseInsensitive(url.searchParams, 'Rarity');
  const rarity = rawRarity && rawRarity.trim() !== '' && rawRarity.trim() !== '0' ? rawRarity.trim() : null;

  return {
    productId,
    categoryId,
    categoryName: categoryId !== null ? (CATEGORY_NAMES[categoryId] ?? null) : null,
    isSealed,
    setNameId,
    rarity,
  };
}

function findLeafTextMatch(doc: Document, pattern: RegExp): string | null {
  const candidates = doc.querySelectorAll('h1, h2, h3, h4, h5, caption, legend, th, div, span, p');
  for (const el of candidates) {
    // Prefer elements with minimal nested markup so we match the header itself, not a page wrapper.
    if (el.children.length > 2) continue;
    const text = normalizeWhitespace(el.textContent);
    if (!text || text.length > 220) continue;
    const match = text.match(pattern);
    if (match?.[1]) {
      const captured = normalizeWhitespace(match[1]);
      if (captured) return captured;
    }
  }
  return null;
}

function extractTitle(doc: Document): string | null {
  // 1. Primary card header: "<Product Title> - Add your prices and quantities below"
  const priceHeader = findLeafTextMatch(doc, /^(.+?)\s*[-–—]\s*Add your prices and quantities below$/i);
  if (priceHeader) return priceHeader;

  // 2. Photos card header: "Listings with photos for <Product Title>"
  const photoHeader = findLeafTextMatch(doc, /^Listings with photos for\s+(.+)$/i);
  if (photoHeader) return photoHeader;

  // 3. Fallback: headings that are not generic portal chrome
  const headings = doc.querySelectorAll('h1, h2, h3');
  for (const heading of headings) {
    const text = normalizeWhitespace(heading.textContent);
    if (!text) continue;
    if (IGNORED_HEADINGS.has(text.toLowerCase())) continue;
    return text;
  }

  // 4. Fallback: document.title stripped of TCGplayer suffix
  const docTitle = normalizeWhitespace(doc.title);
  if (docTitle) {
    const cleaned = docTitle
      .replace(/\s*[-|]\s*TCGplayer.*$/i, '')
      .replace(/^Manage Product\s*[-:]\s*/i, '')
      .trim();
    if (cleaned && !IGNORED_HEADINGS.has(cleaned.toLowerCase())) {
      return cleaned;
    }
  }

  return null;
}

function extractLabelValue(doc: Document, labels: string[]): string | null {
  const lowerLabels = new Set(labels.map((l) => l.toLowerCase()));
  const elements = doc.querySelectorAll('dt, th, strong, b, label, h4, h5, div, span, p');

  for (const el of elements) {
    if (el.children.length > 1) continue;
    const text = normalizeWhitespace(el.textContent).replace(/:$/, '');
    if (!lowerLabels.has(text.toLowerCase())) continue;

    // Next sibling element (e.g., <dt>Set Name</dt><dd>Foundations</dd> or <div>Set Name</div><div>Foundations</div>)
    const nextEl = el.nextElementSibling;
    if (nextEl) {
      const siblingValue = normalizeWhitespace(nextEl.textContent);
      if (siblingValue && !lowerLabels.has(siblingValue.toLowerCase())) {
        return siblingValue;
      }
    }

    // Inline text inside parent after label
    const parent = el.parentElement;
    if (parent && parent.children.length <= 2) {
      const parentText = normalizeWhitespace(parent.textContent);
      const regex = new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:?\\s*(.+)$`, 'i');
      const match = parentText.match(regex);
      if (match?.[1]) {
        const val = normalizeWhitespace(match[1]);
        if (val) return val;
      }
    }
  }

  return null;
}

interface PricingTableResult {
  condition: string | null;
  tcgMarketPrice: number | null;
  tcgLowPrice: number | null;
  tcgLowShipping: number | null;
  tcgLastSoldPrice: number | null;
}

function extractPricingTable(doc: Document): PricingTableResult {
  const empty: PricingTableResult = {
    condition: null,
    tcgMarketPrice: null,
    tcgLowPrice: null,
    tcgLowShipping: null,
    tcgLastSoldPrice: null,
  };

  const tables = doc.querySelectorAll('table');
  for (const table of tables) {
    const headerRow = table.querySelector('thead tr') ?? table.querySelector('tr');
    if (!headerRow) continue;

    const headerCells = Array.from(headerRow.querySelectorAll('th, td')).map((cell) =>
      normalizeWhitespace(cell.textContent).toLowerCase()
    );

    const marketIdx = headerCells.findIndex((h) => h.includes('tcg market price') || h === 'market price');
    const lowestIdx = headerCells.findIndex((h) => h.includes('tcg lowest listing') || h.includes('lowest listing'));
    const lastSoldIdx = headerCells.findIndex((h) => h.includes('tcg last sold') || h.includes('last sold'));
    const conditionIdx = headerCells.findIndex((h) => h.includes('condition'));

    if (marketIdx === -1 && lowestIdx === -1) continue;

    const bodyRows = table.querySelectorAll('tbody tr');
    const allRows = bodyRows.length > 0
      ? Array.from(bodyRows)
      : Array.from(table.querySelectorAll('tr')).slice(1);

    // Filter out empty / "no listings" rows
    const candidateRows = allRows.filter((row) => {
      const cells = row.querySelectorAll('td');
      return cells.length >= 2;
    });

    if (candidateRows.length === 0) continue;

    const pickRow = () => {
      if (conditionIdx !== -1) {
        const unopened = candidateRows.find((r) =>
          /unopened/i.test(normalizeWhitespace(r.querySelectorAll('td')[conditionIdx]?.textContent))
        );
        if (unopened) return unopened;

        const nearMint = candidateRows.find((r) =>
          /near mint/i.test(normalizeWhitespace(r.querySelectorAll('td')[conditionIdx]?.textContent))
        );
        if (nearMint) return nearMint;
      }
      return candidateRows[0];
    };

    const row = pickRow();
    if (!row) continue;

    const cells = Array.from(row.querySelectorAll('td'));
    const getCellText = (idx: number): string => (idx >= 0 ? normalizeWhitespace(cells[idx]?.textContent) : '');

    const conditionText = getCellText(conditionIdx);
    const lowText = getCellText(lowestIdx);
    const lastSoldText = getCellText(lastSoldIdx);
    const marketText = getCellText(marketIdx);

    return {
      condition: conditionText || null,
      tcgMarketPrice: extractFirstPrice(marketText) ?? parseCurrency(marketText),
      tcgLowPrice: extractFirstPrice(lowText) ?? parseCurrency(lowText),
      tcgLowShipping: extractShippingPrice(lowText),
      tcgLastSoldPrice: extractFirstPrice(lastSoldText) ?? parseCurrency(lastSoldText),
    };
  }

  return empty;
}

interface SummaryBarPrices {
  low: number | null;
  median: number | null;
  high: number | null;
}

function extractSummaryBarPrice(doc: Document, label: 'low' | 'median' | 'high'): number | null {
  const candidates = doc.querySelectorAll('th, td, div, span, p, dt, dd');
  for (const el of candidates) {
    if (el.children.length > 0) continue;
    const text = normalizeWhitespace(el.textContent).toLowerCase();
    if (text !== label) continue;

    // Case 1: vertical card/column where price is next sibling element
    const nextEl = el.nextElementSibling;
    if (nextEl) {
      const price = extractFirstPrice(nextEl.textContent) ?? parseCurrency(nextEl.textContent);
      if (price !== null) return price;
    }

    // Case 2: table layout where header row is Low / Median / High and next row holds prices
    const parentRow = el.closest('tr');
    if (parentRow) {
      const cells = Array.from(parentRow.querySelectorAll('th, td'));
      const colIdx = cells.indexOf(el as HTMLTableCellElement);
      const nextRow = parentRow.nextElementSibling ?? parentRow.closest('table')?.querySelector('tbody tr');
      if (colIdx !== -1 && nextRow) {
        const valueCell = nextRow.querySelectorAll('td, th')[colIdx];
        const price = extractFirstPrice(valueCell?.textContent) ?? parseCurrency(valueCell?.textContent);
        if (price !== null) return price;
      }
    }
  }
  return null;
}

function extractSummaryBarPrices(doc: Document): SummaryBarPrices {
  return {
    low: extractSummaryBarPrice(doc, 'low'),
    median: extractSummaryBarPrice(doc, 'median'),
    high: extractSummaryBarPrice(doc, 'high'),
  };
}

function inferIsSealed(condition: string | null, title: string | null): boolean | null {
  if (condition) {
    if (/unopened/i.test(condition)) return true;
    if (/near mint|lightly played|moderately played|heavily played|damaged/i.test(condition)) {
      return false;
    }
  }

  if (title) {
    const lowerTitle = title.toLowerCase();
    if (SEALED_TITLE_KEYWORDS.some((kw) => lowerTitle.includes(kw))) {
      return true;
    }
  }

  return null;
}

export function extractProductContextFromDocument(
  doc: Document,
  urlString: string,
  now: Date = new Date()
): ProductContext | null {
  const urlInfo = parseManageProductUrl(urlString);
  if (!urlInfo) return null;

  const title = extractTitle(doc);
  const setName = extractLabelValue(doc, ['Set Name', 'Set']);
  const domRarity = extractLabelValue(doc, ['Rarity']);
  const domCategory = extractLabelValue(doc, ['Category', 'Product Line', 'Game']);

  const tablePrices = extractPricingTable(doc);
  const summaryPrices = extractSummaryBarPrices(doc);

  const tcgLowPrice = tablePrices.tcgLowPrice ?? summaryPrices.low;
  const tcgMarketPrice = tablePrices.tcgMarketPrice;
  const isSealed = urlInfo.isSealed ?? inferIsSealed(tablePrices.condition, title);

  const warnings: string[] = [];
  if (!title) {
    warnings.push('Could not detect product title from the page.');
  }
  if (tcgMarketPrice === null) {
    warnings.push('TCG Market Price is unavailable or not yet loaded.');
  }
  if (tcgLowPrice === null) {
    warnings.push('TCG Lowest Listing price is unavailable or not yet loaded.');
  }

  return {
    productId: urlInfo.productId,
    title,
    setName,
    categoryId: urlInfo.categoryId,
    categoryName: urlInfo.categoryName ?? domCategory,
    isSealed,
    rarity: urlInfo.rarity ?? domRarity,
    condition: tablePrices.condition,
    tcgMarketPrice,
    tcgLowPrice,
    tcgLowShipping: tablePrices.tcgLowShipping,
    tcgLastSoldPrice: tablePrices.tcgLastSoldPrice,
    tcgMedianPrice: summaryPrices.median,
    tcgHighPrice: summaryPrices.high,
    sourceUrl: urlString,
    extractedAt: now.toISOString(),
    warnings,
  };
}
