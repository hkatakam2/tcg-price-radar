import { normalizeBackendUrl, sanitizeSpreadConfig } from '../shared/pricing';
import { readSseStream } from '../shared/sse';
import {
  DEFAULT_BACKEND_URL,
  DEFAULT_EXTENSION_SETTINGS,
  isManageProductUrl,
  type AggregatedPricesData,
  type ApiErrorResponse,
  type ExtensionMessage,
  type ExtensionSettings,
  type ExtractResponse,
  type Offer,
  type OfferSource,
  type PanelState,
  type PricesState,
  type ProductContext,
  type ProductMapping,
  type SourceStatusItem,
  type SpreadConfig,
  type StreamCompleteEvent,
  type StreamMappingHealedEvent,
  type StreamMappingResolvedEvent,
  type StreamSourceErrorEvent,
  type StreamSourceResultsEvent,
  type StreamSourceSkippedEvent,
  type StreamSourceStartedEvent,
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
      enableGoogleShopping: raw?.enableGoogleShopping === true,
      spread: sanitizeSpreadConfig(raw?.spread),
    };
  } catch {
    return {
      backendUrl: DEFAULT_EXTENSION_SETTINGS.backendUrl,
      enableGoogleShopping: DEFAULT_EXTENSION_SETTINGS.enableGoogleShopping,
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

  const enableGoogleShopping =
    incoming.enableGoogleShopping !== undefined
      ? incoming.enableGoogleShopping === true
      : previous.enableGoogleShopping;

  const clean: ExtensionSettings = {
    backendUrl: normalized,
    enableGoogleShopping,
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

function upsertSourceStatus(sources: SourceStatusItem[], next: SourceStatusItem): SourceStatusItem[] {
  const index = sources.findIndex((item) => item.source === next.source);
  if (index === -1) {
    return [...sources, next];
  }
  const updated = [...sources];
  updated[index] = next;
  return updated;
}

function replaceSourceOffers(
  offers: Offer[],
  source: OfferSource,
  incoming: Offer[],
): Offer[] {
  return [...offers.filter((offer) => offer.source !== source), ...incoming];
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

  const emitIfCurrent = async (prices: PricesState) => {
    if (tabRequestSeq.get(tabId) !== nextSeq) return;
    tabPrices.set(tabId, prices);
    if (await isTabActiveInCurrentWindow(tabId)) {
      broadcastPanelState({ status: 'ready', context, tabId, prices });
    }
  };

  let aggregate: AggregatedPricesData = {
    productId: context.productId,
    query: title,
    classification: null,
    mapping: null,
    offers: [],
    sources: [],
    totalFiltered: 0,
    totalLatencyMs: null,
    fetchedAt: new Date().toISOString(),
    isComplete: false,
  };

  try {
    const settings = await loadSettings();
    const params = new URLSearchParams({
      productId: String(context.productId),
      title,
      includeGoogleShopping: String(settings.enableGoogleShopping),
      outlierThresholdPct: String(settings.spread.outlierThresholdPct),
    });
    if (context.categoryId !== null && context.categoryId > 0) {
      params.set('categoryId', String(context.categoryId));
    }
    if (context.isSealed !== null) {
      params.set('isSealed', String(context.isSealed));
    }
    if (context.tcgMarketPrice !== null && context.tcgMarketPrice > 0) {
      params.set('tcgMarketPrice', String(context.tcgMarketPrice));
    }

    const url = `${settings.backendUrl}/api/prices/stream?${params.toString()}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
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
      await emitIfCurrent({ status: 'error', code, message });
      return;
    }

    if (!response.body) {
      await emitIfCurrent({
        status: 'error',
        code: 'STREAM_UNAVAILABLE',
        message: 'Backend response did not include a readable event stream.',
      });
      return;
    }

    await readSseStream(
      response.body,
      (frame) => {
        if (tabRequestSeq.get(tabId) !== nextSeq) return;

        let parsed: unknown;
        try {
          parsed = JSON.parse(frame.data);
        } catch {
          return;
        }

        if (frame.event === 'mapping_resolved') {
          const evt = parsed as StreamMappingResolvedEvent;
          aggregate = {
            ...aggregate,
            mapping: evt.mapping,
          };
          void emitIfCurrent({ status: 'streaming', data: aggregate });
        } else if (frame.event === 'mapping_healed') {
          const evt = parsed as StreamMappingHealedEvent;
          aggregate = {
            ...aggregate,
            mapping: evt.mapping,
            healedNotice: {
              badValue: evt.badValue,
              reason: evt.reason,
              healedAt: evt.healedAt,
            },
          };
          void emitIfCurrent({ status: 'streaming', data: aggregate });
        } else if (frame.event === 'source_started') {
          const evt = parsed as StreamSourceStartedEvent;
          aggregate = {
            ...aggregate,
            sources: upsertSourceStatus(aggregate.sources, {
              source: evt.source,
              label: evt.label,
              tier: evt.tier,
              status: 'loading',
              offerCount: 0,
              filteredCount: 0,
              latencyMs: null,
              message: null,
            }),
          };
          void emitIfCurrent({ status: 'streaming', data: aggregate });
        } else if (frame.event === 'source_skipped') {
          const evt = parsed as StreamSourceSkippedEvent;
          aggregate = {
            ...aggregate,
            sources: upsertSourceStatus(aggregate.sources, {
              source: evt.source,
              label: evt.label,
              tier: evt.tier,
              status: 'skipped',
              offerCount: 0,
              filteredCount: 0,
              latencyMs: evt.latencyMs,
              message: evt.reason,
            }),
          };
          void emitIfCurrent({ status: 'streaming', data: aggregate });
        } else if (frame.event === 'source_results') {
          const evt = parsed as StreamSourceResultsEvent;
          const nextOffers = replaceSourceOffers(aggregate.offers, evt.source, evt.offers);
          const nextTotalFiltered = nextOffers.filter((o) => o.filterStatus === 'excluded').length;
          aggregate = {
            ...aggregate,
            offers: nextOffers,
            totalFiltered: nextTotalFiltered,
            fetchedAt: evt.fetchedAt,
            sources: upsertSourceStatus(aggregate.sources, {
              source: evt.source,
              label: evt.label,
              tier: evt.tier,
              status: evt.acceptedCount > 0 ? 'loaded' : 'empty',
              offerCount: evt.acceptedCount,
              filteredCount: evt.filteredCount,
              latencyMs: evt.latencyMs,
              message: evt.acceptedCount > 0 ? null : '0 accepted offers',
              env: evt.env,
            }),
          };
          void emitIfCurrent({ status: 'streaming', data: aggregate });
        } else if (frame.event === 'source_error') {
          const evt = parsed as StreamSourceErrorEvent;
          aggregate = {
            ...aggregate,
            sources: upsertSourceStatus(aggregate.sources, {
              source: evt.source,
              label: evt.label,
              tier: evt.tier,
              status: evt.timedOut ? 'timeout' : 'error',
              offerCount: 0,
              filteredCount: 0,
              latencyMs: evt.latencyMs,
              message: evt.message,
            }),
          };
          void emitIfCurrent({ status: 'streaming', data: aggregate });
        } else if (frame.event === 'complete') {
          const evt = parsed as StreamCompleteEvent;
          aggregate = {
            ...aggregate,
            classification: evt.classification,
            mapping: evt.mapping ?? aggregate.mapping,
            totalFiltered: evt.totalFiltered,
            sources: evt.sources,
            totalLatencyMs: evt.totalLatencyMs,
            fetchedAt: evt.fetchedAt,
            isComplete: true,
          };
          void emitIfCurrent({ status: 'loaded', data: aggregate });
        }
      },
      controller.signal,
    );

    if (!aggregate.isComplete && tabRequestSeq.get(tabId) === nextSeq && !controller.signal.aborted) {
      aggregate = { ...aggregate, isComplete: true };
      await emitIfCurrent({ status: 'loaded', data: aggregate });
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return;
    }
    const settings = await loadSettings();
    await emitIfCurrent({
      status: 'error',
      code: 'BACKEND_UNREACHABLE',
      message: `Cannot reach backend at ${settings.backendUrl}. Make sure the server is running or update the URL in Settings.`,
    });
  } finally {
    if (tabAbortControllers.get(tabId) === controller) {
      tabAbortControllers.delete(tabId);
    }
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
      const enabledSerpApi = !previous.enableGoogleShopping && saved.enableGoogleShopping;
      const needsRefetch =
        previous.backendUrl !== saved.backendUrl ||
        previous.spread.outlierThresholdPct !== saved.spread.outlierThresholdPct ||
        enabledSerpApi;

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

  if (message.type === 'GET_MAPPING') {
    void (async () => {
      try {
        const settings = await loadSettings();
        const res = await fetch(
          `${settings.backendUrl}/api/products/${encodeURIComponent(String(message.productId))}/mapping`,
        );
        if (res.status === 404) {
          sendResponse({ ok: true, mapping: null });
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as Partial<ApiErrorResponse>;
          sendResponse({
            ok: false,
            message: body.error?.message ?? `HTTP ${res.status} fetching mapping.`,
          });
          return;
        }
        const data = (await res.json()) as { mapping: ProductMapping };
        sendResponse({ ok: true, mapping: data.mapping });
      } catch {
        sendResponse({ ok: false, message: 'Failed to reach backend for product mapping.' });
      }
    })();
    return true;
  }

  if (message.type === 'SAVE_MAPPING') {
    void (async () => {
      try {
        const settings = await loadSettings();
        const res = await fetch(
          `${settings.backendUrl}/api/products/${encodeURIComponent(String(message.productId))}/mapping`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(message.patch),
          },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as Partial<ApiErrorResponse>;
          sendResponse({
            ok: false,
            message: body.error?.message ?? `HTTP ${res.status} saving mapping.`,
            fieldErrors: body.error?.fieldErrors,
          });
          return;
        }
        const data = (await res.json()) as { mapping: ProductMapping };
        sendResponse({ ok: true, mapping: data.mapping });

        const active = await getActiveTab();
        if (active?.id) {
          const context = await getTabContext(active.id);
          if (context && context.productId === message.productId) {
            void fetchPricesForTab(active.id, context);
          }
        }
      } catch {
        sendResponse({ ok: false, message: 'Failed to reach backend while saving mapping.' });
      }
    })();
    return true;
  }

  if (message.type === 'RESET_MAPPING_FIELD') {
    void (async () => {
      try {
        const settings = await loadSettings();
        const res = await fetch(
          `${settings.backendUrl}/api/products/${encodeURIComponent(String(message.productId))}/mapping/${encodeURIComponent(message.field)}`,
          { method: 'DELETE' },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as Partial<ApiErrorResponse>;
          sendResponse({
            ok: false,
            message: body.error?.message ?? `HTTP ${res.status} resetting field.`,
          });
          return;
        }
        const data = (await res.json()) as { mapping: ProductMapping };
        sendResponse({ ok: true, mapping: data.mapping });

        const active = await getActiveTab();
        if (active?.id) {
          const context = await getTabContext(active.id);
          if (context && context.productId === message.productId) {
            void fetchPricesForTab(active.id, context);
          }
        }
      } catch {
        sendResponse({ ok: false, message: 'Failed to reach backend while resetting field.' });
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
