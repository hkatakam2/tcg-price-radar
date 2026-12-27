import { normalizeBackendUrl, sanitizeSpreadConfig } from '../shared/pricing';
import {
  DEFAULT_BACKEND_URL,
  DEFAULT_EXTENSION_SETTINGS,
  isManageProductUrl,
  type ApiErrorResponse,
  type ExtensionMessage,
  type ExtensionSettings,
  type ExtractResponse,
  type PanelState,
  type PriceLookupResponse,
  type PricesState,
  type ProductContext,
  type SpreadConfig,
} from '../shared/types';

const STORAGE_PREFIX = 'tab_context_';
const SETTINGS_KEY = 'extension_settings';

const tabPrices = new Map<number, PricesState>();
const tabAbortControllers = new Map<number, AbortController>();
const tabRequestSeq = new Map<number, number>();

function storageKey(tabId: number): string {
  return `${STORAGE_PREFIX}${tabId}`;
}

function configureSidePanel(): void {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
      // Ignore on unsupported Chrome versions or test environments.
    });
  }
}

configureSidePanel();

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanel();
});

async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const stored = await chrome.storage.sync.get(SETTINGS_KEY);
    const raw = stored[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
    const normalized = raw?.backendUrl ? normalizeBackendUrl(raw.backendUrl) : null;
    return {
      backendUrl: normalized ?? DEFAULT_BACKEND_URL,
      spread: sanitizeSpreadConfig(raw?.spread),
    };
  } catch {
    return {
      backendUrl: DEFAULT_EXTENSION_SETTINGS.backendUrl,
      spread: { ...DEFAULT_EXTENSION_SETTINGS.spread },
    };
  }
}

async function saveSettings(
  incoming: Partial<Omit<ExtensionSettings, 'spread'>> & { spread?: Partial<SpreadConfig> },
): Promise<{ previous: ExtensionSettings; saved: ExtensionSettings }> {
  const previous = await loadSettings();
  const normalized =
    incoming.backendUrl !== undefined
      ? (normalizeBackendUrl(incoming.backendUrl) ?? DEFAULT_BACKEND_URL)
      : previous.backendUrl;

  const clean: ExtensionSettings = {
    backendUrl: normalized,
    spread: sanitizeSpreadConfig({
      ...previous.spread,
      ...incoming.spread,
    }),
  };
  await chrome.storage.sync.set({ [SETTINGS_KEY]: clean });
  return { previous, saved: clean };
}

async function saveTabContext(tabId: number, context: ProductContext): Promise<void> {
  await chrome.storage.session.set({ [storageKey(tabId)]: context });
}

async function getTabContext(tabId: number): Promise<ProductContext | null> {
  const key = storageKey(tabId);
  const stored = await chrome.storage.session.get(key);
  const value = stored[key];
  return (value as ProductContext | undefined) ?? null;
}

function abortTabPriceFetch(tabId: number): void {
  const controller = tabAbortControllers.get(tabId);
  if (controller) {
    controller.abort();
    tabAbortControllers.delete(tabId);
  }
}

async function clearTabState(tabId: number): Promise<void> {
  abortTabPriceFetch(tabId);
  tabPrices.delete(tabId);
  tabRequestSeq.delete(tabId);
  await chrome.storage.session.remove(storageKey(tabId));
}

function broadcastPanelState(state: PanelState): void {
  const message: ExtensionMessage = { type: 'PANEL_STATE_UPDATED', payload: state };
  chrome.runtime.sendMessage(message).catch(() => {
    // Side Panel is likely closed — safe to ignore.
  });
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

async function isTabActiveInCurrentWindow(tabId: number): Promise<boolean> {
  const active = await getActiveTab();
  return active?.id === tabId;
}

async function fetchPricesForTab(tabId: number, context: ProductContext): Promise<void> {
  abortTabPriceFetch(tabId);

  const nextSeq = (tabRequestSeq.get(tabId) ?? 0) + 1;
  tabRequestSeq.set(tabId, nextSeq);

  const title = context.title?.trim() ?? '';
  if (!title) {
    const errorState: PricesState = {
      status: 'error',
      code: 'MISSING_TITLE',
      message: 'Product title could not be extracted from this page.',
    };
    tabPrices.set(tabId, errorState);
    if (await isTabActiveInCurrentWindow(tabId)) {
      broadcastPanelState({ status: 'ready', context, tabId, prices: errorState });
    }
    return;
  }

  const loadingState: PricesState = { status: 'loading' };
  tabPrices.set(tabId, loadingState);
  if (await isTabActiveInCurrentWindow(tabId)) {
    broadcastPanelState({ status: 'ready', context, tabId, prices: loadingState });
  }

  const controller = new AbortController();
  tabAbortControllers.set(tabId, controller);

  let nextPrices: PricesState;
  try {
    const settings = await loadSettings();
    const params = new URLSearchParams({
      productId: String(context.productId),
      title,
      outlierThresholdPct: String(settings.spread.outlierThresholdPct),
    });
    if (context.isSealed !== null) {
      params.set('isSealed', String(context.isSealed));
    }
    if (context.tcgMarketPrice !== null && context.tcgMarketPrice > 0) {
      params.set('tcgMarketPrice', String(context.tcgMarketPrice));
    }

    const url = `${settings.backendUrl}/api/prices?${params.toString()}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      let code = `HTTP_${response.status}`;
      let message = `Backend returned HTTP ${response.status}.`;
      try {
        const body = (await response.json()) as Partial<ApiErrorResponse>;
        if (body.error?.code) code = body.error.code;
        if (body.error?.message) message = body.error.message;
      } catch {
        // Keep generic HTTP error message.
      }
      nextPrices = { status: 'error', code, message };
    } else {
      const data = (await response.json()) as PriceLookupResponse;
      nextPrices = { status: 'loaded', data };
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return;
    }
    const settings = await loadSettings();
    nextPrices = {
      status: 'error',
      code: 'BACKEND_UNREACHABLE',
      message: `Cannot reach backend at ${settings.backendUrl}. Make sure the server is running or update the URL in Settings.`,
    };
  } finally {
    if (tabAbortControllers.get(tabId) === controller) {
      tabAbortControllers.delete(tabId);
    }
  }

  if (tabRequestSeq.get(tabId) !== nextSeq) {
    return;
  }

  tabPrices.set(tabId, nextPrices);
  if (await isTabActiveInCurrentWindow(tabId)) {
    broadcastPanelState({ status: 'ready', context, tabId, prices: nextPrices });
  }
}

async function requestExtractionFromTab(tabId: number): Promise<PanelState> {
  try {
    const response = (await chrome.tabs.sendMessage(tabId, {
      type: 'REQUEST_EXTRACT',
    } satisfies ExtensionMessage)) as ExtractResponse | undefined;

    if (response?.ok && response.payload) {
      await saveTabContext(tabId, response.payload);
      return {
        status: 'ready',
        context: response.payload,
        tabId,
        prices: { status: 'loading' },
      };
    }

    return {
      status: 'error',
      tabId,
      message: 'Could not extract product data from this page. Try clicking Re-read Page.',
    };
  } catch {
    return {
      status: 'error',
      tabId,
      message: 'Reload the TCGplayer tab to connect TCG Price Radar.',
    };
  }
}

async function syncTabToPanel(tabId: number, forceExtract = false): Promise<PanelState> {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    const state: PanelState = { status: 'unsupported' };
    broadcastPanelState(state);
    return state;
  }

  if (!isManageProductUrl(tab.url)) {
    const state: PanelState = { status: 'unsupported', url: tab.url };
    broadcastPanelState(state);
    return state;
  }

  if (!forceExtract) {
    const cached = await getTabContext(tabId);
    if (cached && cached.sourceUrl === tab.url) {
      const existingPrices = tabPrices.get(tabId);
      const prices: PricesState = existingPrices ?? { status: 'loading' };
      const readyState: PanelState = { status: 'ready', context: cached, tabId, prices };
      broadcastPanelState(readyState);
      if (!existingPrices) {
        void fetchPricesForTab(tabId, cached);
      }
      return readyState;
    }
  }

  broadcastPanelState({ status: 'loading', tabId });
  const resultState = await requestExtractionFromTab(tabId);
  broadcastPanelState(resultState);
  if (resultState.status === 'ready') {
    void fetchPricesForTab(tabId, resultState.context);
  }
  return resultState;
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  if (!message?.type) return false;

  if (message.type === 'CONTEXT_UPDATED') {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return false;

    void (async () => {
      await saveTabContext(tabId, message.payload);
      tabPrices.delete(tabId);
      if (await isTabActiveInCurrentWindow(tabId)) {
        broadcastPanelState({
          status: 'ready',
          context: message.payload,
          tabId,
          prices: { status: 'loading' },
        });
      }
      void fetchPricesForTab(tabId, message.payload);
    })();
    return false;
  }

  if (message.type === 'GET_ACTIVE_STATE') {
    void (async () => {
      const active = await getActiveTab();
      if (!active?.id) {
        sendResponse({ status: 'unsupported' } satisfies PanelState);
        return;
      }
      const state = await syncTabToPanel(active.id, false);
      sendResponse(state);
    })();
    return true;
  }

  if (message.type === 'REQUEST_EXTRACT') {
    void (async () => {
      const active = await getActiveTab();
      if (!active?.id) {
        sendResponse({ status: 'unsupported' } satisfies PanelState);
        return;
      }
      const state = await syncTabToPanel(active.id, true);
      sendResponse(state);
    })();
    return true;
  }

  if (message.type === 'REFRESH_PRICES') {
    void (async () => {
      const active = await getActiveTab();
      if (!active?.id) {
        sendResponse({ ok: false });
        return;
      }
      const context = await getTabContext(active.id);
      if (!context) {
        await syncTabToPanel(active.id, true);
        sendResponse({ ok: true });
        return;
      }
      await fetchPricesForTab(active.id, context);
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === 'GET_SETTINGS') {
    void (async () => {
      const settings = await loadSettings();
      sendResponse(settings);
    })();
    return true;
  }

  if (message.type === 'SAVE_SETTINGS') {
    void (async () => {
      const { previous, saved } = await saveSettings(message.payload);
      const needsRefetch =
        previous.backendUrl !== saved.backendUrl ||
        previous.spread.outlierThresholdPct !== saved.spread.outlierThresholdPct;

      sendResponse({ ok: true, settings: saved, refetched: needsRefetch });

      if (needsRefetch) {
        const active = await getActiveTab();
        if (active?.id) {
          const context = await getTabContext(active.id);
          if (context) {
            void fetchPricesForTab(active.id, context);
          }
        }
      }
    })();
    return true;
  }

  return false;
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  void syncTabToPanel(activeInfo.tabId, false);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!tab.active) return;
  if (changeInfo.url || changeInfo.status === 'complete') {
    void syncTabToPanel(tabId, Boolean(changeInfo.url));
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearTabState(tabId);
});
