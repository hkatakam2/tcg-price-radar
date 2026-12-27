import {
  computeDelta,
  computeNetSpread,
  evaluateOutlier,
  normalizeBackendUrl,
  sanitizeSpreadConfig,
} from '../shared/pricing';
import {
  DEFAULT_BACKEND_URL,
  DEFAULT_EXTENSION_SETTINGS,
  DEFAULT_SPREAD_CONFIG,
  type ExtensionMessage,
  type ExtensionSettings,
  type Offer,
  type PanelState,
  type PricesState,
  type ProductContext,
  type SourceStatusItem,
} from '../shared/types';

function mustGetEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const statusPill = mustGetEl<HTMLSpanElement>('status-pill');
const refreshBtn = mustGetEl<HTMLButtonElement>('refresh-btn');
const retryBtn = mustGetEl<HTMLButtonElement>('retry-btn');

const settingsBtn = mustGetEl<HTMLButtonElement>('settings-btn');
const settingsPanel = mustGetEl<HTMLElement>('settings-panel');
const backendUrlInput = mustGetEl<HTMLInputElement>('backend-url-input');
const cfgTcgFee = mustGetEl<HTMLInputElement>('cfg-tcg-fee');
const cfgPayFee = mustGetEl<HTMLInputElement>('cfg-pay-fee');
const cfgPayFixed = mustGetEl<HTMLInputElement>('cfg-pay-fixed');
const cfgOutboundShip = mustGetEl<HTMLInputElement>('cfg-outbound-ship');
const cfgBuyerTax = mustGetEl<HTMLInputElement>('cfg-buyer-tax');
const cfgOutlierPct = mustGetEl<HTMLInputElement>('cfg-outlier-pct');
const cfgMinDollars = mustGetEl<HTMLInputElement>('cfg-min-dollars');
const cfgMinPct = mustGetEl<HTMLInputElement>('cfg-min-pct');
const settingsSaveBtn = mustGetEl<HTMLButtonElement>('settings-save-btn');
const settingsResetBtn = mustGetEl<HTMLButtonElement>('settings-reset-btn');
const settingsFeedback = mustGetEl<HTMLDivElement>('settings-feedback');

const viewUnsupported = mustGetEl<HTMLElement>('view-unsupported');
const viewLoading = mustGetEl<HTMLElement>('view-loading');
const viewError = mustGetEl<HTMLElement>('view-error');
const viewReady = mustGetEl<HTMLElement>('view-ready');

const errorMessage = mustGetEl<HTMLParagraphElement>('error-message');
const productTitle = mustGetEl<HTMLHeadingElement>('product-title');
const metaChips = mustGetEl<HTMLDivElement>('meta-chips');
const warningsBox = mustGetEl<HTMLElement>('warnings-box');
const warningsList = mustGetEl<HTMLUListElement>('warnings-list');

const priceMarket = mustGetEl<HTMLSpanElement>('price-market');
const priceLow = mustGetEl<HTMLSpanElement>('price-low');
const priceLowShipping = mustGetEl<HTMLSpanElement>('price-low-shipping');
const priceLastSold = mustGetEl<HTMLSpanElement>('price-last-sold');
const secondaryPrices = mustGetEl<HTMLDivElement>('secondary-prices');
const priceMedian = mustGetEl<HTMLSpanElement>('price-median');
const priceHigh = mustGetEl<HTMLSpanElement>('price-high');
const extractedAt = mustGetEl<HTMLSpanElement>('extracted-at');

const sourceMetaBadge = mustGetEl<HTMLSpanElement>('source-meta-badge');
const toggleSerpapiBtn = mustGetEl<HTMLButtonElement>('toggle-serpapi-btn');
const refreshPricesBtn = mustGetEl<HTMLButtonElement>('refresh-prices-btn');
const sourcePills = mustGetEl<HTMLDivElement>('source-pills');
const summaryBar = mustGetEl<HTMLDivElement>('summary-bar');
const toggleNetSpread = mustGetEl<HTMLInputElement>('toggle-net-spread');
const toggleOosWrap = mustGetEl<HTMLLabelElement>('toggle-oos-wrap');
const toggleShowOos = mustGetEl<HTMLInputElement>('toggle-show-oos');
const toggleOosLabel = mustGetEl<HTMLSpanElement>('toggle-oos-label');
const toggleFilteredWrap = mustGetEl<HTMLLabelElement>('toggle-filtered-wrap');
const toggleShowFiltered = mustGetEl<HTMLInputElement>('toggle-show-filtered');
const toggleFilteredLabel = mustGetEl<HTMLSpanElement>('toggle-filtered-label');
const marketMissingNotice = mustGetEl<HTMLDivElement>('market-missing-notice');
const pricesLoading = mustGetEl<HTMLDivElement>('prices-loading');
const pricesError = mustGetEl<HTMLDivElement>('prices-error');
const pricesErrorCode = mustGetEl<HTMLElement>('prices-error-code');
const pricesErrorMessage = mustGetEl<HTMLParagraphElement>('prices-error-message');
const pricesRetryBtn = mustGetEl<HTMLButtonElement>('prices-retry-btn');
const pricesEmpty = mustGetEl<HTMLDivElement>('prices-empty');
const offersTable = mustGetEl<HTMLTableElement>('offers-table');
const offersDeltaHeader = mustGetEl<HTMLTableCellElement>('offers-delta-header');
const offersTbody = mustGetEl<HTMLTableSectionElement>('offers-tbody');
const pricesFooter = mustGetEl<HTMLDivElement>('prices-footer');

let currentSettings: ExtensionSettings = {
  backendUrl: DEFAULT_EXTENSION_SETTINGS.backendUrl,
  enableGoogleShopping: DEFAULT_EXTENSION_SETTINGS.enableGoogleShopping,
  spread: { ...DEFAULT_SPREAD_CONFIG },
};
let lastPanelState: PanelState | null = null;
let showFilteredOffers = false;
let showOutOfStockOffers = false;

function formatMoney(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `$${value.toFixed(2)}`;
}

function formatSignedMoney(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  return value < 0 ? `-$${abs}` : value > 0 ? `+$${abs}` : '$0.00';
}

function formatSignedPercent(value: number): string {
  const abs = Math.abs(value).toFixed(1);
  return value < 0 ? `-${abs}%` : value > 0 ? `+${abs}%` : '0.0%';
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatRelativeFreshness(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

function formatProductTypeLabel(productType: string): string {
  return productType.replace(/_/g, ' ');
}

function renderSerpapiToggleButton(): void {
  const enabled = currentSettings.enableGoogleShopping;
  toggleSerpapiBtn.textContent = enabled ? 'SerpApi: ON' : 'SerpApi: OFF';
  toggleSerpapiBtn.className = enabled
    ? 'btn-toggle btn-toggle-on'
    : 'btn-toggle btn-toggle-off';
  toggleSerpapiBtn.setAttribute('aria-pressed', String(enabled));
}

function setVisibleView(target: 'unsupported' | 'loading' | 'error' | 'ready'): void {
  viewUnsupported.classList.toggle('hidden', target !== 'unsupported');
  viewLoading.classList.toggle('hidden', target !== 'loading');
  viewError.classList.toggle('hidden', target !== 'error');
  viewReady.classList.toggle('hidden', target !== 'ready');
}

function setStatusPill(label: string, tone: 'ready' | 'warn' | 'error' | 'neutral'): void {
  statusPill.textContent = label;
  statusPill.className = `status-pill status-${tone}`;
}

function appendChip(text: string, extraClass?: string): void {
  const chip = document.createElement('span');
  chip.className = extraClass ? `chip ${extraClass}` : 'chip';
  chip.textContent = text;
  metaChips.appendChild(chip);
}

function formatShippingSub(offer: Offer): string {
  if (offer.shippingUnknown || offer.shippingPrice === null) {
    return `${formatMoney(offer.itemPrice)} · Ship unknown`;
  }
  if (offer.shippingPrice === 0) {
    return `${formatMoney(offer.itemPrice)} + Free ship`;
  }
  return `${formatMoney(offer.itemPrice)} + ${formatMoney(offer.shippingPrice)}`;
}

function populateSettingsInputs(settings: ExtensionSettings): void {
  backendUrlInput.value = settings.backendUrl;
  cfgTcgFee.value = String(settings.spread.tcgFeePct);
  cfgPayFee.value = String(settings.spread.paymentFeePct);
  cfgPayFixed.value = String(settings.spread.paymentFixedFee);
  cfgOutboundShip.value = String(settings.spread.outboundShipping);
  cfgBuyerTax.value = String(settings.spread.buyerTaxPct);
  cfgOutlierPct.value = String(settings.spread.outlierThresholdPct);
  cfgMinDollars.value = String(settings.spread.minSpreadDollars);
  cfgMinPct.value = String(settings.spread.minSpreadPct);
  toggleNetSpread.checked = settings.spread.showNetSpread;
}

function readSettingsNumber(input: HTMLInputElement, fallback: number): number {
  const parsed = Number.parseFloat(input.value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isOutOfStockOffer(offer: Offer): boolean {
  return offer.stockStatus === 'out_of_stock' || offer.inStock === false;
}

function getMerchantLabel(offer: Offer): string {
  return offer.merchantName?.trim() || offer.sourceLabel;
}

function getSourceGroupClass(offer: Offer): string {
  if (offer.sourceGroup === 'big_box') return 'source-tag source-tag-bigbox';
  if (offer.sourceGroup === 'lgs') return 'source-tag source-tag-lgs';
  return 'source-tag source-tag-marketplace';
}

function getConfidenceLabel(offer: Offer): string {
  switch (offer.matchConfidence) {
    case 'catalog':
      return 'Catalog Match';
    case 'upc':
      return 'UPC Match';
    case 'verified':
      return 'Verified';
    default:
      return 'Title Match';
  }
}

function renderSourcePills(sources: SourceStatusItem[]): void {
  sourcePills.replaceChildren();
  if (sources.length === 0) {
    sourcePills.classList.add('hidden');
    return;
  }

  for (const src of sources) {
    const pill = document.createElement('span');
    pill.className = `source-pill source-pill-${src.status}`;

    const dot = document.createElement('span');
    dot.className = 'source-pill-dot';
    dot.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    const latencySuffix = src.latencyMs !== null ? ` · ${src.latencyMs}ms` : '';

    if (src.status === 'loading') {
      text.textContent = `${src.label}: loading...`;
    } else if (src.status === 'loaded') {
      text.textContent = `${src.label}: ${src.offerCount}${latencySuffix}`;
    } else if (src.status === 'empty') {
      text.textContent = `${src.label}: 0${latencySuffix}`;
    } else if (src.status === 'skipped') {
      const isPaused = src.message?.toLowerCase().includes('paused');
      text.textContent = isPaused ? `${src.label}: Off` : `${src.label}: N/A`;
    } else if (src.status === 'timeout') {
      text.textContent = `${src.label}: timeout`;
    } else {
      text.textContent = `${src.label}: error`;
    }

    if (src.message) {
      pill.title = src.message;
    }

    pill.append(dot, text);
    sourcePills.appendChild(pill);
  }

  sourcePills.classList.remove('hidden');
}

function renderOffersTable(offers: Offer[], tcgMarketPrice: number | null): void {
  offersTbody.replaceChildren();
  const { spread } = currentSettings;
  const netMode = spread.showNetSpread;
  const hasMarket =
    tcgMarketPrice !== null && Number.isFinite(tcgMarketPrice) && tcgMarketPrice > 0;
  offersDeltaHeader.textContent = netMode ? 'Net Spread' : 'Delta';

  const evaluatedAccepted = offers
    .filter((offer) => offer.filterStatus !== 'excluded')
    .map((offer) => {
      const outlier = evaluateOutlier(offer.landedPrice, tcgMarketPrice, spread.outlierThresholdPct);
      const netResult = netMode ? computeNetSpread(offer.landedPrice, tcgMarketPrice, spread) : null;
      const isOos = isOutOfStockOffer(offer);
      return {
        offer,
        isOutlier: outlier.isOutlier,
        outlierReason: outlier.outlierReason,
        netResult,
        isOos,
      };
    });

  const inStockNormal = evaluatedAccepted
    .filter((item) => !item.isOos && !item.isOutlier)
    .sort((a, b) => {
      if (netMode && hasMarket && a.netResult && b.netResult) {
        if (a.netResult.netSpread !== b.netResult.netSpread) {
          return b.netResult.netSpread - a.netResult.netSpread;
        }
      }
      if (a.offer.landedPrice !== b.offer.landedPrice) {
        return a.offer.landedPrice - b.offer.landedPrice;
      }
      return a.offer.itemPrice - b.offer.itemPrice;
    });

  const inStockOutliers = evaluatedAccepted
    .filter((item) => !item.isOos && item.isOutlier)
    .sort((a, b) => a.offer.landedPrice - b.offer.landedPrice);

  const outOfStockRows = showOutOfStockOffers
    ? evaluatedAccepted
        .filter((item) => item.isOos)
        .sort((a, b) => a.offer.landedPrice - b.offer.landedPrice)
    : [];

  const excludedRows = showFilteredOffers
    ? offers
        .filter((offer) => offer.filterStatus === 'excluded')
        .map((offer) => ({
          offer,
          isOutlier: false,
          outlierReason: null,
          netResult: null,
          isOos: isOutOfStockOffer(offer),
          isExcluded: true,
        }))
    : [];

  const rowsToRender = [
    ...inStockNormal.map((item) => ({ ...item, isExcluded: false })),
    ...inStockOutliers.map((item) => ({ ...item, isExcluded: false })),
    ...outOfStockRows.map((item) => ({ ...item, isExcluded: false })),
    ...excludedRows,
  ];

  for (const { offer, isOutlier, outlierReason, netResult, isOos, isExcluded } of rowsToRender) {
    const row = document.createElement('tr');
    const rawDelta = !netMode ? computeDelta(offer.landedPrice, tcgMarketPrice) : null;

    if (isExcluded) {
      row.classList.add('offer-row-excluded');
    } else if (isOos) {
      row.classList.add('offer-row-oos');
    } else if (isOutlier) {
      row.classList.add('offer-row-outlier');
    } else if (netMode ? netResult?.meetsTarget : rawDelta?.isCheaper) {
      row.classList.add('offer-row-cheaper');
    }

    // Listing column
    const listingCell = document.createElement('td');
    listingCell.className = 'col-listing';

    const metaLine = document.createElement('div');
    metaLine.className = 'offer-meta';
    const sourceBadge = document.createElement('span');
    sourceBadge.className = getSourceGroupClass(offer);
    sourceBadge.textContent = getMerchantLabel(offer);
    metaLine.appendChild(sourceBadge);

    const confBadge = document.createElement('span');
    confBadge.className =
      offer.matchConfidence === 'catalog' || offer.matchConfidence === 'upc'
        ? 'confidence-badge confidence-badge-catalog'
        : 'confidence-badge';
    confBadge.textContent = getConfidenceLabel(offer);
    metaLine.appendChild(confBadge);

    if (isExcluded) {
      const excludedBadge = document.createElement('span');
      excludedBadge.className = 'excluded-badge';
      excludedBadge.textContent = 'Excluded';
      if (offer.excludeReason) excludedBadge.title = offer.excludeReason;
      metaLine.appendChild(excludedBadge);
    } else if (isOos) {
      const stockBadge = document.createElement('span');
      stockBadge.className = 'stock-badge stock-badge-oos';
      stockBadge.textContent = 'Out of Stock';
      metaLine.appendChild(stockBadge);
    } else if (isOutlier) {
      const outlierBadge = document.createElement('span');
      outlierBadge.className = 'outlier-badge';
      outlierBadge.textContent = 'Verify: Outlier';
      if (outlierReason) outlierBadge.title = outlierReason;
      metaLine.appendChild(outlierBadge);
    } else if (offer.stockStatus === 'in_stock') {
      const stockBadge = document.createElement('span');
      stockBadge.className = 'stock-badge stock-badge-in';
      stockBadge.textContent = 'In Stock';
      metaLine.appendChild(stockBadge);
    } else if (offer.stockStatus === 'unknown') {
      const stockBadge = document.createElement('span');
      stockBadge.className = 'stock-badge stock-badge-unknown';
      stockBadge.textContent = 'Check Stock';
      metaLine.appendChild(stockBadge);
    } else if (offer.condition) {
      const cond = document.createElement('span');
      cond.className = 'offer-cond';
      cond.textContent = offer.condition;
      metaLine.appendChild(cond);
    }
    listingCell.appendChild(metaLine);

    const link = document.createElement('a');
    link.className = 'offer-title-link';
    link.href = offer.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = offer.title;
    link.textContent = offer.title;
    listingCell.appendChild(link);

    if (isExcluded && offer.excludeReason) {
      const reasonEl = document.createElement('div');
      reasonEl.className = 'offer-sub';
      reasonEl.textContent = offer.excludeReason;
      listingCell.appendChild(reasonEl);
    } else if (isOutlier && outlierReason) {
      const reasonEl = document.createElement('div');
      reasonEl.className = 'offer-sub offer-sub-warn';
      reasonEl.textContent = outlierReason;
      listingCell.appendChild(reasonEl);
    }

    // Landed price column
    const landedCell = document.createElement('td');
    landedCell.className = 'col-num';
    const landedMain = document.createElement('div');
    landedMain.className = 'offer-landed';
    landedMain.textContent = formatMoney(
      netMode && netResult ? netResult.sourceLandedWithTax : offer.landedPrice,
    );
    const landedSub = document.createElement('div');
    landedSub.className = offer.shippingUnknown ? 'offer-sub offer-sub-warn' : 'offer-sub';
    landedSub.textContent =
      netMode && spread.buyerTaxPct > 0
        ? `${formatShippingSub(offer)} + ${spread.buyerTaxPct}% tax`
        : formatShippingSub(offer);
    landedCell.append(landedMain, landedSub);

    // Delta / Net Spread column
    const deltaCell = document.createElement('td');
    deltaCell.className = 'col-num';
    if (isExcluded || isOos) {
      deltaCell.textContent = '—';
      deltaCell.classList.add('offer-sub');
    } else if (netMode) {
      if (netResult) {
        const deltaMain = document.createElement('div');
        deltaMain.className = netResult.isProfitable ? 'delta-cheaper' : 'delta-negative';
        deltaMain.textContent = formatSignedMoney(netResult.netSpread);
        deltaMain.title = `TCG Net Payout ${formatMoney(netResult.tcgNetPayout)} − Landed ${formatMoney(netResult.sourceLandedWithTax)}`;

        const deltaSub = document.createElement('div');
        deltaSub.className = netResult.isProfitable
          ? 'offer-sub delta-cheaper'
          : 'offer-sub delta-negative';
        deltaSub.textContent = formatSignedPercent(netResult.netSpreadPct);
        deltaCell.append(deltaMain, deltaSub);
      } else {
        deltaCell.textContent = '—';
        deltaCell.classList.add('offer-sub');
      }
    } else if (rawDelta) {
      const deltaMain = document.createElement('div');
      deltaMain.className = rawDelta.isCheaper ? 'delta-cheaper' : 'delta-higher';
      deltaMain.textContent = formatSignedMoney(rawDelta.dollarDelta);
      const deltaSub = document.createElement('div');
      deltaSub.className = rawDelta.isCheaper ? 'offer-sub delta-cheaper' : 'offer-sub';
      deltaSub.textContent = formatSignedPercent(rawDelta.percentDelta);
      deltaCell.append(deltaMain, deltaSub);
    } else {
      deltaCell.textContent = '—';
      deltaCell.classList.add('offer-sub');
    }

    row.append(listingCell, landedCell, deltaCell);
    offersTbody.appendChild(row);
  }
}

function renderPrices(prices: PricesState, tcgMarketPrice: number | null): void {
  pricesLoading.classList.add('hidden');
  pricesError.classList.add('hidden');
  pricesEmpty.classList.add('hidden');
  offersTable.classList.add('hidden');
  pricesFooter.classList.add('hidden');
  sourceMetaBadge.classList.add('hidden');
  sourcePills.classList.add('hidden');
  summaryBar.classList.add('hidden');
  marketMissingNotice.classList.add('hidden');

  renderSerpapiToggleButton();
  const isBusy = prices.status === 'loading' || prices.status === 'streaming';
  refreshPricesBtn.disabled = isBusy;
  refreshPricesBtn.textContent = isBusy ? 'Loading...' : 'Refresh';

  if (prices.status === 'idle' || prices.status === 'loading') {
    pricesLoading.classList.remove('hidden');
    return;
  }

  if (prices.status === 'error') {
    pricesErrorCode.textContent = prices.code;
    pricesErrorMessage.textContent = prices.message;
    pricesError.classList.remove('hidden');
    return;
  }

  const { data } = prices;
  const isStreaming = prices.status === 'streaming';
  renderSourcePills(data.sources);

  const activeSources = data.sources.filter(
    (s) => s.status === 'loaded' || s.status === 'empty' || s.status === 'loading',
  );
  const badgeText = isStreaming
    ? 'Live · Streaming'
    : `${activeSources.length} source${activeSources.length === 1 ? '' : 's'} · Live`;
  sourceMetaBadge.textContent = badgeText;
  sourceMetaBadge.className = 'slice-badge badge-live';
  sourceMetaBadge.classList.remove('hidden');

  const acceptedAll = data.offers.filter((o) => o.filterStatus !== 'excluded');
  const oosCount = acceptedAll.filter((o) => isOutOfStockOffer(o)).length;
  const inStockCount = acceptedAll.length - oosCount;
  const filteredCount = data.offers.filter((o) => o.filterStatus === 'excluded').length;

  toggleNetSpread.checked = currentSettings.spread.showNetSpread;
  toggleShowOos.checked = showOutOfStockOffers;
  if (oosCount > 0) {
    toggleOosLabel.textContent = `Show Out of Stock (${oosCount})`;
    toggleOosWrap.classList.remove('hidden');
  } else {
    toggleOosWrap.classList.add('hidden');
  }

  toggleShowFiltered.checked = showFilteredOffers;
  if (filteredCount > 0) {
    toggleFilteredLabel.textContent = `Show filtered (${filteredCount})`;
    toggleFilteredWrap.classList.remove('hidden');
  } else {
    toggleFilteredWrap.classList.add('hidden');
  }
  summaryBar.classList.remove('hidden');

  if (tcgMarketPrice === null || !Number.isFinite(tcgMarketPrice) || tcgMarketPrice <= 0) {
    marketMissingNotice.classList.remove('hidden');
  }

  const hasVisibleRows =
    inStockCount > 0 || (showOutOfStockOffers && oosCount > 0) || (showFilteredOffers && filteredCount > 0);
  if (!hasVisibleRows) {
    if (isStreaming) {
      pricesLoading.classList.remove('hidden');
    } else {
      pricesEmpty.classList.remove('hidden');
    }
  } else {
    renderOffersTable(data.offers, tcgMarketPrice);
    offersTable.classList.remove('hidden');
  }

  const typeLabel = data.classification?.productType
    ? ` · ${formatProductTypeLabel(data.classification.productType)}`
    : '';
  const oosText = oosCount > 0 ? ` · ${oosCount} OOS` : '';
  const filteredText = filteredCount > 0 ? ` · ${filteredCount} filtered` : '';
  const latencyText = data.totalLatencyMs !== null ? ` · ${data.totalLatencyMs}ms` : '';
  const freshness = isStreaming ? 'streaming...' : `Updated ${formatRelativeFreshness(data.fetchedAt)}`;
  pricesFooter.textContent = `${inStockCount} in-stock offer${inStockCount === 1 ? '' : 's'}${oosText}${filteredText}${typeLabel}${latencyText} · ${freshness}`;
  pricesFooter.classList.remove('hidden');
}

function renderContext(context: ProductContext, prices: PricesState): void {
  productTitle.textContent = context.title ?? '—';

  metaChips.replaceChildren();
  appendChip(`ID #${context.productId}`, 'chip-id');

  if (context.categoryName) {
    appendChip(context.categoryName);
  } else if (context.categoryId !== null) {
    appendChip(`Category #${context.categoryId}`);
  }

  if (context.isSealed === true) {
    appendChip('Sealed', 'chip-sealed');
  } else if (context.isSealed === false) {
    appendChip('Single');
  }

  if (context.setName) {
    appendChip(`Set: ${context.setName}`);
  }

  if (context.condition) {
    appendChip(context.condition);
  }

  if (context.rarity) {
    appendChip(`Rarity: ${context.rarity}`);
  }

  warningsList.replaceChildren();
  if (context.warnings.length > 0) {
    for (const warning of context.warnings) {
      const li = document.createElement('li');
      li.textContent = warning;
      warningsList.appendChild(li);
    }
    warningsBox.classList.remove('hidden');
    setStatusPill('Partial', 'warn');
  } else {
    warningsBox.classList.add('hidden');
    setStatusPill('Connected', 'ready');
  }

  priceMarket.textContent = formatMoney(context.tcgMarketPrice);
  priceLow.textContent = formatMoney(context.tcgLowPrice);

  if (context.tcgLowShipping !== null) {
    priceLowShipping.textContent =
      context.tcgLowShipping === 0 ? '+ Free ship' : `+ ${formatMoney(context.tcgLowShipping)} ship`;
  } else {
    priceLowShipping.textContent = '';
  }

  priceLastSold.textContent = formatMoney(context.tcgLastSoldPrice);

  const hasSecondary = context.tcgMedianPrice !== null || context.tcgHighPrice !== null;
  secondaryPrices.classList.toggle('hidden', !hasSecondary);
  priceMedian.textContent = formatMoney(context.tcgMedianPrice);
  priceHigh.textContent = formatMoney(context.tcgHighPrice);

  renderPrices(prices, context.tcgMarketPrice);

  extractedAt.textContent = `Extracted at ${formatTime(context.extractedAt)}`;
  setVisibleView('ready');
}

function renderState(state: PanelState): void {
  lastPanelState = state;
  switch (state.status) {
    case 'unsupported':
      setStatusPill('Idle', 'neutral');
      setVisibleView('unsupported');
      refreshBtn.disabled = true;
      break;
    case 'loading':
      setStatusPill('Reading', 'neutral');
      setVisibleView('loading');
      refreshBtn.disabled = true;
      break;
    case 'error':
      setStatusPill('Offline', 'error');
      errorMessage.textContent = state.message;
      setVisibleView('error');
      refreshBtn.disabled = false;
      break;
    case 'ready':
      renderContext(state.context, state.prices);
      refreshBtn.disabled = false;
      break;
  }
}

function reRenderCurrentPrices(): void {
  if (lastPanelState?.status === 'ready') {
    renderPrices(lastPanelState.prices, lastPanelState.context.tcgMarketPrice);
  }
}

function showSettingsFeedback(message: string, isError = false): void {
  settingsFeedback.textContent = message;
  settingsFeedback.className = isError
    ? 'settings-feedback settings-feedback-error'
    : 'settings-feedback settings-feedback-ok';
  settingsFeedback.classList.remove('hidden');
}

async function loadSettings(): Promise<void> {
  try {
    const settings = (await chrome.runtime.sendMessage({
      type: 'GET_SETTINGS',
    } satisfies ExtensionMessage)) as ExtensionSettings | undefined;
    if (settings) {
      currentSettings = {
        backendUrl: settings.backendUrl ?? DEFAULT_BACKEND_URL,
        enableGoogleShopping: settings.enableGoogleShopping === true,
        spread: sanitizeSpreadConfig(settings.spread),
      };
    }
  } catch {
    currentSettings = {
      backendUrl: DEFAULT_EXTENSION_SETTINGS.backendUrl,
      enableGoogleShopping: DEFAULT_EXTENSION_SETTINGS.enableGoogleShopping,
      spread: { ...DEFAULT_SPREAD_CONFIG },
    };
  }
  populateSettingsInputs(currentSettings);
  renderSerpapiToggleButton();
  reRenderCurrentPrices();
}

async function persistSettings(
  next: ExtensionSettings,
  feedbackPrefix = 'Saved',
): Promise<void> {
  const normalized = normalizeBackendUrl(next.backendUrl);
  if (!normalized) {
    showSettingsFeedback('Enter a valid http:// or https:// backend URL.', true);
    return;
  }

  settingsSaveBtn.disabled = true;
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'SAVE_SETTINGS',
      payload: {
        backendUrl: normalized,
        enableGoogleShopping: next.enableGoogleShopping === true,
        spread: sanitizeSpreadConfig(next.spread),
      },
    } satisfies ExtensionMessage)) as
      | { ok: boolean; settings?: ExtensionSettings; refetched?: boolean }
      | undefined;

    if (response?.ok) {
      currentSettings = {
        backendUrl: response.settings?.backendUrl ?? normalized,
        enableGoogleShopping: response.settings?.enableGoogleShopping === true,
        spread: sanitizeSpreadConfig(response.settings?.spread ?? next.spread),
      };
      populateSettingsInputs(currentSettings);
      renderSerpapiToggleButton();
      reRenderCurrentPrices();
      showSettingsFeedback(
        response.refetched ? `${feedbackPrefix}. Refreshing prices...` : `${feedbackPrefix}.`,
      );
    } else {
      showSettingsFeedback('Could not save settings.', true);
    }
  } catch {
    showSettingsFeedback('Failed to reach extension service worker.', true);
  } finally {
    settingsSaveBtn.disabled = false;
  }
}

async function requestActiveState(): Promise<void> {
  try {
    const state = (await chrome.runtime.sendMessage({
      type: 'GET_ACTIVE_STATE',
    } satisfies ExtensionMessage)) as PanelState | undefined;
    if (state) {
      renderState(state);
    } else {
      renderState({ status: 'unsupported' });
    }
  } catch {
    renderState({
      status: 'error',
      message: 'Could not communicate with the extension service worker.',
    });
  }
}

async function triggerReExtract(): Promise<void> {
  refreshBtn.disabled = true;
  refreshBtn.textContent = 'Reading...';
  try {
    const state = (await chrome.runtime.sendMessage({
      type: 'REQUEST_EXTRACT',
    } satisfies ExtensionMessage)) as PanelState | undefined;
    if (state) {
      renderState(state);
    }
  } catch {
    renderState({
      status: 'error',
      message: 'Reload the TCGplayer tab to connect TCG Price Radar.',
    });
  } finally {
    refreshBtn.textContent = 'Re-read';
  }
}

async function triggerPriceRefresh(): Promise<void> {
  refreshPricesBtn.disabled = true;
  refreshPricesBtn.textContent = 'Loading...';
  try {
    await chrome.runtime.sendMessage({
      type: 'REFRESH_PRICES',
    } satisfies ExtensionMessage);
  } catch {
    refreshPricesBtn.disabled = false;
    refreshPricesBtn.textContent = 'Refresh';
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message?.type === 'PANEL_STATE_UPDATED') {
    renderState(message.payload);
  }
});

settingsBtn.addEventListener('click', () => {
  const isHidden = settingsPanel.classList.toggle('hidden');
  settingsBtn.setAttribute('aria-expanded', String(!isHidden));
  if (!isHidden) {
    settingsFeedback.classList.add('hidden');
    void loadSettings();
  }
});

settingsSaveBtn.addEventListener('click', () => {
  void persistSettings({
    backendUrl: backendUrlInput.value,
    enableGoogleShopping: currentSettings.enableGoogleShopping,
    spread: {
      ...currentSettings.spread,
      tcgFeePct: readSettingsNumber(cfgTcgFee, DEFAULT_SPREAD_CONFIG.tcgFeePct),
      paymentFeePct: readSettingsNumber(cfgPayFee, DEFAULT_SPREAD_CONFIG.paymentFeePct),
      paymentFixedFee: readSettingsNumber(cfgPayFixed, DEFAULT_SPREAD_CONFIG.paymentFixedFee),
      outboundShipping: readSettingsNumber(cfgOutboundShip, DEFAULT_SPREAD_CONFIG.outboundShipping),
      buyerTaxPct: readSettingsNumber(cfgBuyerTax, DEFAULT_SPREAD_CONFIG.buyerTaxPct),
      outlierThresholdPct: readSettingsNumber(cfgOutlierPct, DEFAULT_SPREAD_CONFIG.outlierThresholdPct),
      minSpreadDollars: readSettingsNumber(cfgMinDollars, DEFAULT_SPREAD_CONFIG.minSpreadDollars),
      minSpreadPct: readSettingsNumber(cfgMinPct, DEFAULT_SPREAD_CONFIG.minSpreadPct),
    },
  });
});

settingsResetBtn.addEventListener('click', () => {
  void persistSettings(
    {
      backendUrl: DEFAULT_EXTENSION_SETTINGS.backendUrl,
      enableGoogleShopping: DEFAULT_EXTENSION_SETTINGS.enableGoogleShopping,
      spread: { ...DEFAULT_SPREAD_CONFIG },
    },
    'Reset to defaults',
  );
});

toggleSerpapiBtn.addEventListener('click', () => {
  const nextEnabled = !currentSettings.enableGoogleShopping;
  currentSettings = {
    ...currentSettings,
    enableGoogleShopping: nextEnabled,
  };
  renderSerpapiToggleButton();
  void chrome.runtime.sendMessage({
    type: 'SAVE_SETTINGS',
    payload: { enableGoogleShopping: nextEnabled },
  } satisfies ExtensionMessage);
});

toggleNetSpread.addEventListener('change', () => {
  currentSettings = {
    ...currentSettings,
    spread: {
      ...currentSettings.spread,
      showNetSpread: toggleNetSpread.checked,
    },
  };
  reRenderCurrentPrices();
  void chrome.runtime.sendMessage({
    type: 'SAVE_SETTINGS',
    payload: { spread: { showNetSpread: toggleNetSpread.checked } },
  } satisfies ExtensionMessage);
});

toggleShowOos.addEventListener('change', () => {
  showOutOfStockOffers = toggleShowOos.checked;
  reRenderCurrentPrices();
});

toggleShowFiltered.addEventListener('change', () => {
  showFilteredOffers = toggleShowFiltered.checked;
  reRenderCurrentPrices();
});

refreshBtn.addEventListener('click', () => {
  void triggerReExtract();
});

retryBtn.addEventListener('click', () => {
  void triggerReExtract();
});

refreshPricesBtn.addEventListener('click', () => {
  void triggerPriceRefresh();
});

pricesRetryBtn.addEventListener('click', () => {
  void triggerPriceRefresh();
});

void loadSettings().finally(() => {
  void requestActiveState();
});
