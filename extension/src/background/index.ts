import {
  isManageProductUrl,
  type ExtensionMessage,
  type ExtractResponse,
  type PanelState,
  type ProductContext,
} from '../shared/types';

const STORAGE_PREFIX = 'tab_context_';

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

async function saveTabContext(tabId: number, context: ProductContext): Promise<void> {
  await chrome.storage.session.set({ [storageKey(tabId)]: context });
}

async function getTabContext(tabId: number): Promise<ProductContext | null> {
  const key = storageKey(tabId);
  const stored = await chrome.storage.session.get(key);
  const value = stored[key];
  return (value as ProductContext | undefined) ?? null;
}

async function clearTabContext(tabId: number): Promise<void> {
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

async function requestExtractionFromTab(tabId: number): Promise<PanelState> {
  try {
    const response = (await chrome.tabs.sendMessage(tabId, {
      type: 'REQUEST_EXTRACT',
    } satisfies ExtensionMessage)) as ExtractResponse | undefined;

    if (response?.ok && response.payload) {
      await saveTabContext(tabId, response.payload);
      return { status: 'ready', context: response.payload, tabId };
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
      const readyState: PanelState = { status: 'ready', context: cached, tabId };
      broadcastPanelState(readyState);
      return readyState;
    }
  }

  broadcastPanelState({ status: 'loading', tabId });
  const resultState = await requestExtractionFromTab(tabId);
  broadcastPanelState(resultState);
  return resultState;
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  if (!message?.type) return false;

  if (message.type === 'CONTEXT_UPDATED') {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return false;

    void (async () => {
      await saveTabContext(tabId, message.payload);
      if (await isTabActiveInCurrentWindow(tabId)) {
        broadcastPanelState({ status: 'ready', context: message.payload, tabId });
      }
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
  void clearTabContext(tabId);
});
