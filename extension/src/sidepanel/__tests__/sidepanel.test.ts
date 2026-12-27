// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EXTENSION_SETTINGS,
  type ExtensionMessage,
  type PanelState,
} from '../../shared/types';

const htmlPath = path.resolve(__dirname, '../index.html');
const sidepanelHtml = fs.readFileSync(htmlPath, 'utf8');

function makeReadyState(tcgMarketPrice: number | null): PanelState {
  return {
    status: 'ready',
    tabId: 1,
    context: {
      productId: 238746,
      title: 'Modern Horizons 2 Set Booster Box',
      setName: 'Modern Horizons 2',
      categoryId: 1,
      categoryName: 'Magic',
      isSealed: true,
      rarity: null,
      condition: null,
      tcgMarketPrice,
      tcgLowPrice: 145,
      tcgLowShipping: 0,
      tcgLastSoldPrice: 148,
      tcgMedianPrice: 150,
      tcgHighPrice: 170,
      sourceUrl: 'https://store.tcgplayer.com/admin/product/manage/238746',
      extractedAt: '2026-12-27T15:00:00.000Z',
      warnings: [],
    },
    prices: {
      status: 'loaded',
      data: {
        productId: 238746,
        query: 'Modern Horizons 2 Set Booster Box',
        classification: {
          productType: 'set_booster_box',
          language: 'en',
          effectiveQuery: 'Modern Horizons 2 Set Booster Box',
          negativeKeywords: ['-empty'],
        },
        filteredCount: 1,
        source: {
          id: 'ebay_bin',
          label: 'eBay BIN',
          mode: 'live',
          env: 'production',
          totalReturned: 3,
          latencyMs: 320,
        },
        fetchedAt: '2026-12-27T15:00:01.000Z',
        offers: [
          {
            source: 'ebay_bin',
            sourceLabel: 'eBay BIN',
            itemId: 'normal',
            title: 'Modern Horizons 2 Set Booster Box Factory Sealed',
            itemPrice: 100,
            shippingPrice: 0,
            shippingUnknown: false,
            landedPrice: 100,
            currency: 'USD',
            inStock: true,
            condition: 'New',
            url: 'https://www.ebay.com/itm/1',
            matchConfidence: 'title',
            fetchedAt: '2026-12-27T15:00:01.000Z',
            isOutlier: false,
            outlierReason: null,
            filterStatus: 'accepted',
            excludeReason: null,
          },
          {
            source: 'ebay_bin',
            sourceLabel: 'eBay BIN',
            itemId: 'outlier',
            title: 'Suspiciously Cheap Box Sealed',
            itemPrice: 45,
            shippingPrice: 0,
            shippingUnknown: false,
            landedPrice: 45,
            currency: 'USD',
            inStock: true,
            condition: 'New',
            url: 'https://www.ebay.com/itm/2',
            matchConfidence: 'title',
            fetchedAt: '2026-12-27T15:00:01.000Z',
            isOutlier: true,
            outlierReason: '30% of TCG Market (< 40% threshold)',
            filterStatus: 'accepted',
            excludeReason: null,
          },
          {
            source: 'ebay_bin',
            sourceLabel: 'eBay BIN',
            itemId: 'excluded',
            title: 'Single Booster Pack Sealed',
            itemPrice: 5.99,
            shippingPrice: 0,
            shippingUnknown: false,
            landedPrice: 5.99,
            currency: 'USD',
            inStock: true,
            condition: 'New',
            url: 'https://www.ebay.com/itm/3',
            matchConfidence: 'title',
            fetchedAt: '2026-12-27T15:00:01.000Z',
            isOutlier: false,
            outlierReason: null,
            filterStatus: 'excluded',
            excludeReason: 'Single booster pack listing',
          },
        ],
      },
    },
  };
}

describe('Side Panel Slice 3 UI', () => {
  let sendMessageMock: ReturnType<typeof vi.fn>;
  let messageListeners: Array<(msg: ExtensionMessage) => void>;
  let activeState: PanelState;

  beforeEach(async () => {
    vi.resetModules();
    document.open();
    document.write(sidepanelHtml);
    document.close();

    activeState = makeReadyState(150);
    messageListeners = [];
    sendMessageMock = vi.fn(async (msg: ExtensionMessage) => {
      if (msg.type === 'GET_SETTINGS') {
        return {
          ...DEFAULT_EXTENSION_SETTINGS,
          spread: { ...DEFAULT_EXTENSION_SETTINGS.spread },
        };
      }
      if (msg.type === 'GET_ACTIVE_STATE') {
        return activeState;
      }
      if (msg.type === 'SAVE_SETTINGS') {
        return {
          ok: true,
          refetched: false,
          settings: {
            ...DEFAULT_EXTENSION_SETTINGS,
            spread: {
              ...DEFAULT_EXTENSION_SETTINGS.spread,
              ...msg.payload.spread,
            },
          },
        };
      }
      return undefined;
    });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage: sendMessageMock,
        onMessage: {
          addListener: (fn: (msg: ExtensionMessage) => void) => {
            messageListeners.push(fn);
          },
        },
      },
    };

    await import('../index');
    // Allow async loadSettings() -> requestActiveState() microtasks to flush.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  it('renders Raw Delta, Verify: Outlier badge, and toggles Net Spread and Show filtered', () => {
    const header = document.getElementById('offers-delta-header')!;
    const tbody = document.getElementById('offers-tbody')!;
    const filteredLabel = document.getElementById('toggle-filtered-label')!;
    const toggleNetSpread = document.getElementById('toggle-net-spread') as HTMLInputElement;
    const toggleShowFiltered = document.getElementById('toggle-show-filtered') as HTMLInputElement;

    // Initial state: Raw Delta, 2 accepted rows (normal first, outlier second), 1 hidden excluded.
    expect(header.textContent).toBe('Delta');
    expect(filteredLabel.textContent).toBe('Show filtered (1)');
    expect(tbody.querySelectorAll('tr')).toHaveLength(2);
    expect(tbody.querySelectorAll('tr')[0]?.classList.contains('offer-row-cheaper')).toBe(true);
    expect(tbody.querySelectorAll('tr')[1]?.classList.contains('offer-row-outlier')).toBe(true);
    expect(tbody.querySelectorAll('tr')[1]?.textContent).toContain('Verify: Outlier');

    // Toggle Net Spread on -> instant recalc & SAVE_SETTINGS call.
    toggleNetSpread.checked = true;
    toggleNetSpread.dispatchEvent(new Event('change'));
    expect(header.textContent).toBe('Net Spread');
    expect(tbody.querySelectorAll('tr')[0]?.textContent).toContain('+$22.07');
    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'SAVE_SETTINGS',
      payload: { spread: { showNetSpread: true } },
    });

    // Toggle Show filtered on -> excluded row appears with reason.
    toggleShowFiltered.checked = true;
    toggleShowFiltered.dispatchEvent(new Event('change'));
    expect(tbody.querySelectorAll('tr')).toHaveLength(3);
    expect(tbody.querySelectorAll('tr')[2]?.textContent).toContain('Excluded');
    expect(tbody.querySelectorAll('tr')[2]?.textContent).toContain('Single booster pack listing');
  });

  it('shows neutral notice and skips outlier badge when tcgMarketPrice is missing', () => {
    const notice = document.getElementById('market-missing-notice')!;
    const tbody = document.getElementById('offers-tbody')!;

    for (const listener of messageListeners) {
      listener({ type: 'PANEL_STATE_UPDATED', payload: makeReadyState(null) });
    }

    expect(notice.classList.contains('hidden')).toBe(false);
    expect(tbody.textContent).not.toContain('Verify: Outlier');
  });
});
