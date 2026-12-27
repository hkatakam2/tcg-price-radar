import { computeDelta, normalizeBackendUrl } from '../shared/pricing';
import {
  DEFAULT_BACKEND_URL,
  type ExtensionMessage,
  type ExtensionSettings,
  type Offer,
  type PanelState,
  type PricesState,
  type ProductContext,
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
const refreshPricesBtn = mustGetEl<HTMLButtonElement>('refresh-prices-btn');
const pricesLoading = mustGetEl<HTMLDivElement>('prices-loading');
const pricesError = mustGetEl<HTMLDivElement>('prices-error');
const pricesErrorCode = mustGetEl<HTMLElement>('prices-error-code');
const pricesErrorMessage = mustGetEl<HTMLParagraphElement>('prices-error-message');
const pricesRetryBtn = mustGetEl<HTMLButtonElement>('prices-retry-btn');
const pricesEmpty = mustGetEl<HTMLDivElement>('prices-empty');
const offersTable = mustGetEl<HTMLTableElement>('offers-table');
const offersTbody = mustGetEl<HTMLTableSectionElement>('offers-tbody');
const pricesFooter = mustGetEl<HTMLDivElement>('prices-footer');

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

function renderOffersTable(offers: Offer[], tcgMarketPrice: number | null): void {
  offersTbody.replaceChildren();

  for (const offer of offers) {
    const row = document.createElement('tr');
    const delta = computeDelta(offer.landedPrice, tcgMarketPrice);
    if (delta?.isCheaper) {
      row.classList.add('offer-row-cheaper');
    }

    // Listing column (source tag + truncated clickable title with tooltip)
    const listingCell = document.createElement('td');
    listingCell.className = 'col-listing';

    const metaLine = document.createElement('div');
    metaLine.className = 'offer-meta';
    const sourceBadge = document.createElement('span');
    sourceBadge.className = 'source-tag';
    sourceBadge.textContent = offer.sourceLabel;
    metaLine.appendChild(sourceBadge);

    if (offer.condition) {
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

    // Landed price column
    const landedCell = document.createElement('td');
    landedCell.className = 'col-num';
    const landedMain = document.createElement('div');
    landedMain.className = 'offer-landed';
    landedMain.textContent = formatMoney(offer.landedPrice);
    const landedSub = document.createElement('div');
    landedSub.className = offer.shippingUnknown ? 'offer-sub offer-sub-warn' : 'offer-sub';
    landedSub.textContent = formatShippingSub(offer);
    landedCell.append(landedMain, landedSub);

    // Delta column
    const deltaCell = document.createElement('td');
    deltaCell.className = 'col-num';
    if (delta) {
      const deltaMain = document.createElement('div');
      deltaMain.className = delta.isCheaper ? 'delta-cheaper' : 'delta-higher';
      deltaMain.textContent = formatSignedMoney(delta.dollarDelta);
      const deltaSub = document.createElement('div');
      deltaSub.className = delta.isCheaper ? 'offer-sub delta-cheaper' : 'offer-sub';
      deltaSub.textContent = formatSignedPercent(delta.percentDelta);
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

  refreshPricesBtn.disabled = prices.status === 'loading';
  refreshPricesBtn.textContent = prices.status === 'loading' ? 'Loading...' : 'Refresh';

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
  const modeLabel =
    data.source.mode === 'mock'
      ? 'eBay BIN · Mock'
      : data.source.env === 'sandbox'
        ? 'eBay BIN · Sandbox'
        : 'eBay BIN · Live';
  sourceMetaBadge.textContent = modeLabel;
  sourceMetaBadge.className =
    data.source.mode === 'mock'
      ? 'slice-badge badge-mock'
      : data.source.env === 'sandbox'
        ? 'slice-badge badge-sandbox'
        : 'slice-badge badge-live';
  sourceMetaBadge.classList.remove('hidden');

  if (data.offers.length === 0) {
    pricesEmpty.classList.remove('hidden');
  } else {
    renderOffersTable(data.offers, tcgMarketPrice);
    offersTable.classList.remove('hidden');
  }

  pricesFooter.textContent = `${data.offers.length} offer${data.offers.length === 1 ? '' : 's'} · ${data.source.latencyMs}ms · Updated ${formatTime(data.fetchedAt)}`;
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

function showSettingsFeedback(message: string, isError = false): void {
  settingsFeedback.textContent = message;
  settingsFeedback.className = isError
    ? 'settings-feedback settings-feedback-error'
    : 'settings-feedback settings-feedback-ok';
  settingsFeedback.classList.remove('hidden');
}

async function loadSettingsIntoForm(): Promise<void> {
  try {
    const settings = (await chrome.runtime.sendMessage({
      type: 'GET_SETTINGS',
    } satisfies ExtensionMessage)) as ExtensionSettings | undefined;
    backendUrlInput.value = settings?.backendUrl ?? DEFAULT_BACKEND_URL;
  } catch {
    backendUrlInput.value = DEFAULT_BACKEND_URL;
  }
}

async function saveBackendUrl(rawUrl: string): Promise<void> {
  const normalized = normalizeBackendUrl(rawUrl);
  if (!normalized) {
    showSettingsFeedback('Enter a valid http:// or https:// backend URL.', true);
    return;
  }

  settingsSaveBtn.disabled = true;
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'SAVE_SETTINGS',
      payload: { backendUrl: normalized },
    } satisfies ExtensionMessage)) as { ok: boolean; settings?: ExtensionSettings } | undefined;

    if (response?.ok) {
      backendUrlInput.value = response.settings?.backendUrl ?? normalized;
      showSettingsFeedback('Saved. Refreshing prices...');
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
    void loadSettingsIntoForm();
  }
});

settingsSaveBtn.addEventListener('click', () => {
  void saveBackendUrl(backendUrlInput.value);
});

settingsResetBtn.addEventListener('click', () => {
  backendUrlInput.value = DEFAULT_BACKEND_URL;
  void saveBackendUrl(DEFAULT_BACKEND_URL);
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

void requestActiveState();
