# Slice 1: Chrome Extension Shell & TCGplayer Page Context Extraction

**GitHub Issue:** [#1](https://github.com/hkatakam2/tcg-price-radar/issues/1)

## Goal
Build the minimal Manifest V3 Chrome extension shell that activates on the TCGplayer Seller Portal Manage Product page, reliably extracts product identity and pricing context from the URL and DOM, and displays it in an isolated UI panel.

## User-Visible Outcome
When opening `https://store.tcgplayer.com/admin/product/manage/238746?OnlyMyInventory=true&CategoryId=1&SetNameId=0&Rarity=0&IsSealed=true&DidSearch=true` in Chrome, the TCG Price Radar Side Panel (or Shadow DOM drawer) displays the extracted Product ID (`238746`), product name, set name, category, sealed flag, and TCGplayer Market/Low reference prices—with zero extra network requests to TCGplayer.

## Scope

### Extension
- Scaffold Manifest V3 extension (`extension/`) with TypeScript build config and minimal permissions (`activeTab`, `sidePanel`, `storage`, host permission for `https://store.tcgplayer.com/admin/product/manage/*`).
- Content script that parses:
  - `tcgplayer_product_id` from URL path (`/admin/product/manage/<id>`).
  - Query parameters (`CategoryId`, `IsSealed`, `SetNameId`, `Rarity`).
  - Product name, set name, category label, and displayed TCGplayer Market/Low prices from the DOM with resilient fallback selectors.
- Background service worker relaying extracted context from the active tab to the UI panel and handling tab switches/navigation updates.
- Isolated UI using Chrome's Side Panel API (`chrome.sidePanel`) or a Shadow DOM container displaying the parsed context and an empty-state placeholder table for external prices.

### Backend
- None in this slice (UI displays local page context only).

### Data
- In-memory context payload contract (`ProductContext` TypeScript interface) shared with future backend slices:
  - `productId`, `title`, `setName`, `categoryId`, `isSealed`, `rarity`, `tcgMarketPrice`, `tcgLowPrice`, `sourceUrl`, `extractedAt`.

## Acceptance Criteria
- [ ] Extension loads cleanly as an unpacked MV3 extension in Chrome with no console errors.
- [ ] Navigating to `https://store.tcgplayer.com/admin/product/manage/238746?...` extracts `productId: 238746`, `categoryId: 1`, `isSealed: true`, title, set, and Market/Low prices accurately.
- [ ] Switching between two different Manage Product tabs or navigating to a new product ID updates the panel automatically.
- [ ] Panel styles are completely isolated from TCGplayer admin page CSS (no layout breakage on the host page).
- [ ] Missing or unparseable DOM fields degrade gracefully (show `—` and an inline notice) rather than crashing.
- [ ] Manual "Re-read Page" action re-extracts context on demand.

## Edge Cases & Pitfalls
- **SPA / delayed DOM rendering:** TCGplayer admin pages may populate pricing widgets asynchronously after `document_idle`; use a bounded `MutationObserver` or retry loop with timeout.
- **Currency parsing:** Prices may include `$`, commas, or `"—"`/`"N/A"` when no market data exists.
- **Missing query parameters:** Users can land on `/admin/product/manage/238746` without `?IsSealed=true`; infer `isSealed` from DOM labels when the query param is absent.

## Dependencies
- None (starting slice).
