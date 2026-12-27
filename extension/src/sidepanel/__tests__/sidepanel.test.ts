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
        totalFiltered: 1,
        totalLatencyMs: 320,
        isComplete: true,
        sources: [
          {
            source: 'ebay_bin',
            label: 'eBay BIN',
            tier: 1,
            status: 'loaded',
            offerCount: 2,
            filteredCount: 1,
            latencyMs: 320,
            message: null,
            env: 'production',
          },
          {
            source: 'manapool',
            label: 'Mana Pool',
            tier: 1,
            status: 'loaded',
            offerCount: 1,
            filteredCount: 0,
            latencyMs: 190,
            message: null,
            env: 'production',
          },
          {
            source: 'google_shopping',
            label: 'Google Shopping',
            tier: 2,
            status: 'skipped',
            offerCount: 0,
            filteredCount: 0,
            latencyMs: 0,
            message: 'Paused (toggle SerpApi ON to search)',
          },
        ],
        fetchedAt: new Date().toISOString(),
        offers: [
          {
            source: 'ebay_bin',
            sourceLabel: 'eBay BIN',
            merchantName: 'eBay',
            sourceGroup: 'marketplace',
            stockStatus: 'in_stock',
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
            fetchedAt: new Date().toISOString(),
            isOutlier: false,
            outlierReason: null,
            filterStatus: 'accepted',
            excludeReason: null,
          },
          {
            source: 'manapool',
            sourceLabel: 'Mana Pool',
            merchantName: 'Mana Pool',
            sourceGroup: 'marketplace',
            stockStatus: 'out_of_stock',
            itemId: 'mp-oos',
            title: 'Modern Horizons 2 Set Booster Box (Mana Pool)',
            itemPrice: 95,
            shippingPrice: null,
            shippingUnknown: true,
            landedPrice: 95,
            currency: 'USD',
            inStock: false,
            condition: 'Factory Sealed',
            url: 'https://manapool.com/sealed/mh2/set-booster-box',
            matchConfidence: 'catalog',
            fetchedAt: new Date().toISOString(),
            isOutlier: false,
            outlierReason: null,
            filterStatus: 'accepted',
            excludeReason: null,
          },
          {
            source: 'ebay_bin',
            sourceLabel: 'eBay BIN',
            merchantName: 'eBay',
            sourceGroup: 'marketplace',
            stockStatus: 'in_stock',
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
            fetchedAt: new Date().toISOString(),
            isOutlier: true,
            outlierReason: '30% of TCG Market (< 40% threshold)',
            filterStatus: 'accepted',
            excludeReason: null,
          },
          {
            source: 'ebay_bin',
            sourceLabel: 'eBay BIN',
            merchantName: 'eBay',
            sourceGroup: 'marketplace',
            stockStatus: 'in_stock',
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
            fetchedAt: new Date().toISOString(),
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

describe('Side Panel Slice 3 & 4 UI', () => {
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
            enableGoogleShopping: msg.payload.enableGoogleShopping ?? false,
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

    // Initial state: Raw Delta, 2 accepted in-stock rows (normal first, outlier second), OOS & excluded hidden.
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

  it('renders source status pills, hides OOS by default, and toggles SerpApi ON/OFF', () => {
    const pills = document.getElementById('source-pills')!;
    const serpBtn = document.getElementById('toggle-serpapi-btn') as HTMLButtonElement;
    const oosLabel = document.getElementById('toggle-oos-label')!;
    const toggleShowOos = document.getElementById('toggle-show-oos') as HTMLInputElement;
    const tbody = document.getElementById('offers-tbody')!;
    const footer = document.getElementById('prices-footer')!;

    expect(pills.textContent).toContain('eBay BIN: 2 · 320ms');
    expect(pills.textContent).toContain('Mana Pool: 1 · 190ms');
    expect(pills.textContent).toContain('Google Shopping: Off');
    expect(footer.textContent).toContain('just now');

    // SerpApi defaults OFF to protect 250/mo quota; clicking turns it ON and persists.
    expect(serpBtn.textContent).toBe('SerpApi: OFF');
    expect(serpBtn.getAttribute('aria-pressed')).toBe('false');
    serpBtn.click();
    expect(serpBtn.textContent).toBe('SerpApi: ON');
    expect(serpBtn.getAttribute('aria-pressed')).toBe('true');
    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'SAVE_SETTINGS',
      payload: { enableGoogleShopping: true },
    });

    // OOS row hidden by default, shown greyed out with Catalog Match badge when toggled.
    expect(oosLabel.textContent).toBe('Show Out of Stock (1)');
    expect(tbody.querySelectorAll('tr')).toHaveLength(2);
    toggleShowOos.checked = true;
    toggleShowOos.dispatchEvent(new Event('change'));
    const rows = tbody.querySelectorAll('tr');
    expect(rows).toHaveLength(3);
    expect(rows[2]?.classList.contains('offer-row-oos')).toBe(true);
    expect(rows[2]?.textContent).toContain('Out of Stock');
    expect(rows[2]?.textContent).toContain('Catalog Match');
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

  it('renders Verified header badge, validates inline errors in Fix Match, and saves only changed fields', async () => {
    const state = makeReadyState(150);
    if (state.status === 'ready' && state.prices.status === 'loaded') {
      state.prices.data.mapping = {
        tcgplayerId: 238746,
        categoryId: 1,
        title: 'Modern Horizons 2 Set Booster Box',
        setName: 'Modern Horizons 2',
        productType: 'set_booster_box',
        isSealed: true,
        language: 'en',
        upc: '036000291452',
        altUpcs: [],
        asin: null,
        manapoolId: null,
        verifiedUrls: { bestbuy: 'https://www.bestbuy.com/site/mh2' },
        verifiedFields: ['upc', 'verified_urls.bestbuy'],
        matchSource: 'user_verified',
        createdAt: '2026-12-27T15:00:00.000Z',
        updatedAt: '2026-12-27T15:00:00.000Z',
      };
    }

    for (const listener of messageListeners) {
      listener({ type: 'PANEL_STATE_UPDATED', payload: state });
    }

    const badge = document.getElementById('mapping-badge')!;
    const chips = document.getElementById('meta-chips')!;
    expect(badge.textContent).toBe('Verified');
    expect(chips.textContent).toContain('UPC: 036000291452');

    // Open Fix Match drawer
    const fixBtn = document.getElementById('fix-match-btn') as HTMLButtonElement;
    const panel = document.getElementById('fix-match-panel')!;
    fixBtn.click();
    expect(panel.classList.contains('hidden')).toBe(false);

    // Invalid UPC check digit + malformed URL show inline errors without sending SAVE_MAPPING
    const fmUpc = document.getElementById('fm-upc') as HTMLInputElement;
    const fmBestbuy = document.getElementById('fm-url-bestbuy') as HTMLInputElement;
    const fmAsin = document.getElementById('fm-asin') as HTMLInputElement;
    const fmSave = document.getElementById('fm-save-btn') as HTMLButtonElement;

    fmUpc.value = '036000291459';
    fmBestbuy.value = 'not-a-url';
    sendMessageMock.mockClear();
    fmSave.click();
    await Promise.resolve();

    expect(document.getElementById('fm-err-upc')!.textContent).toContain('check digit');
    expect(document.getElementById('fm-err-bestbuy')!.textContent).toContain('valid http');
    expect(sendMessageMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'SAVE_MAPPING' }),
    );

    // Fix invalid fields and add only ASIN -> SAVE_MAPPING sends only { asin } (preserving UPC/URL)
    fmUpc.value = '036000291452';
    fmBestbuy.value = 'https://www.bestbuy.com/site/mh2';
    fmAsin.value = 'b08xxxxxx1';
    fmSave.click();
    await Promise.resolve();

    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'SAVE_MAPPING',
      productId: 238746,
      patch: { asin: 'B08XXXXXX1' },
    });
  });

  it('shows Auto-healed banner and supports one-click row verification', async () => {
    const state = makeReadyState(150);
    if (state.status === 'ready' && state.prices.status === 'loaded') {
      state.prices.data.healedNotice = {
        badValue: '0630509925568',
        reason: 'Auto-resolved UPC 0630509925568 returned only outlier listings',
        healedAt: new Date().toISOString(),
      };
    }

    for (const listener of messageListeners) {
      listener({ type: 'PANEL_STATE_UPDATED', payload: state });
    }

    const healNotice = document.getElementById('heal-notice')!;
    expect(healNotice.classList.contains('hidden')).toBe(false);
    expect(healNotice.textContent).toContain('0630509925568');

    const verifyBtn = document.querySelector<HTMLButtonElement>('.btn-verify-row');
    expect(verifyBtn).not.toBeNull();
    sendMessageMock.mockClear();
    verifyBtn!.click();
    await Promise.resolve();

    expect(sendMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'SAVE_MAPPING',
        productId: 238746,
      }),
    );
  });
});
