import type { ExtensionMessage, ExtractResponse, ProductContext } from '../shared/types';
import { extractProductContextFromDocument } from './parser';

const OBSERVER_DEBOUNCE_MS = 250;
const OBSERVER_MAX_DURATION_MS = 8000;

let lastSerializedPayload: string | null = null;
let lastHref = window.location.href;
let observer: MutationObserver | null = null;
let debounceTimer: number | null = null;
let stopTimer: number | null = null;

function serializeForDiff(context: ProductContext): string {
  const { extractedAt: _ignored, ...rest } = context;
  return JSON.stringify(rest);
}

function hasCompleteCoreData(context: ProductContext | null): boolean {
  if (!context) return false;
  return context.title !== null && (context.tcgMarketPrice !== null || context.tcgLowPrice !== null);
}

function publishContext(force = false): ProductContext | null {
  const context = extractProductContextFromDocument(document, window.location.href);
  if (!context) return null;

  const serialized = serializeForDiff(context);
  if (force || serialized !== lastSerializedPayload) {
    lastSerializedPayload = serialized;
    const msg: ExtensionMessage = { type: 'CONTEXT_UPDATED', payload: context };
    chrome.runtime.sendMessage(msg).catch(() => {
      // Service worker may be asleep or reloading; safe to ignore.
    });
  }

  return context;
}

function stopObserving(): void {
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (stopTimer !== null) {
    window.clearTimeout(stopTimer);
    stopTimer = null;
  }
}

function startObserving(): void {
  stopObserving();
  if (!document.body) return;

  observer = new MutationObserver(() => {
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      lastSerializedPayload = null;
      const context = publishContext(true);
      if (!hasCompleteCoreData(context)) {
        startObserving();
      }
      return;
    }

    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }

    debounceTimer = window.setTimeout(() => {
      const context = publishContext(false);
      if (hasCompleteCoreData(context)) {
        stopObserving();
      }
    }, OBSERVER_DEBOUNCE_MS);
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  stopTimer = window.setTimeout(() => {
    stopObserving();
  }, OBSERVER_MAX_DURATION_MS);
}

function handleNavigation(): void {
  if (window.location.href === lastHref) return;
  lastHref = window.location.href;
  lastSerializedPayload = null;
  const context = publishContext(true);
  if (!hasCompleteCoreData(context)) {
    startObserving();
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message?.type === 'REQUEST_EXTRACT') {
    const context = publishContext(true);
    const response: ExtractResponse = { ok: context !== null, payload: context };
    sendResponse(response);
  }
  return false;
});

window.addEventListener('popstate', handleNavigation);
window.addEventListener('hashchange', handleNavigation);

const initialContext = publishContext(true);
if (!hasCompleteCoreData(initialContext)) {
  startObserving();
}
