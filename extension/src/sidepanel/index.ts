import type { ExtensionMessage, PanelState, ProductContext } from '../shared/types';

function mustGetEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const statusPill = mustGetEl<HTMLSpanElement>('status-pill');
const refreshBtn = mustGetEl<HTMLButtonElement>('refresh-btn');
const retryBtn = mustGetEl<HTMLButtonElement>('retry-btn');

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

function formatMoney(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `$${value.toFixed(2)}`;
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

function renderContext(context: ProductContext): void {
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
      renderContext(state.context);
      refreshBtn.disabled = false;
      break;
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
    refreshBtn.textContent = 'Re-read Page';
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message?.type === 'PANEL_STATE_UPDATED') {
    renderState(message.payload);
  }
});

refreshBtn.addEventListener('click', () => {
  void triggerReExtract();
});

retryBtn.addEventListener('click', () => {
  void triggerReExtract();
});

void requestActiveState();
