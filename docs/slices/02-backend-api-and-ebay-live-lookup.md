# Slice 2: Thin Backend API & Live eBay Buy-It-Now Comparison

**GitHub Issue:** [#2](https://github.com/hkatakam2/tcg-price-radar/issues/2)

## Goal
Stand up the thin backend API service, wire the Chrome extension's background service worker to it, and integrate the first official live marketplace source—the **eBay Browse API**—so real Buy It Now listings appear directly inside the panel.

## User-Visible Outcome
Opening a TCGplayer Manage Product page triggers a lookup to the local/deployed backend, which returns live **eBay Buy It Now (New)** listings sorted by lowest `price + shipping`, rendered in the extension panel with clickable links, landed price, and raw delta vs. TCGplayer Market.

## Scope

### Extension
- Update background service worker to POST/GET product context to the backend (`GET /api/prices?productId=...&title=...&isSealed=...`).
- Add extension options/settings view for configuring the backend base URL (defaulting to local dev URL).
- Render a ranked offers table showing: Source (`eBay BIN`), Item Title (truncated with tooltip), Item Price + Shipping, Landed Price, Delta vs. TCGplayer Market (`$` and `%`), and direct listing link opening in a new tab.
- Add loading spinner, error state, and **Refresh** button.

### Backend
- Scaffold thin HTTP API service (`backend/`) in **Node.js/TypeScript** (matching `extension/`) with `.env.example`, health endpoint (`GET /health`), and structured error handling.
- Keep the service AWS-ready from day 1: stateless, 100% configured via environment variables, with graceful shutdown (`SIGTERM`/`SIGINT`) and a `GET /health` endpoint so it can be containerized and deployed to AWS in [Slice 4b](04b-aws-cloud-deployment.md) without rewrites.
- Implement eBay OAuth2 client-credentials token caching (auto-refresh before expiry) and **eBay Browse API** adapter:
  - Filter to `buyingOptions:{FIXED_PRICE}` (Buy It Now only).
  - Filter condition to `New`.
  - Sort by `price` (including shipping) ascending and return top N candidates.
  - Normalize response into a unified `Offer` schema (`source`, `title`, `itemPrice`, `shippingPrice`, `landedPrice`, `currency`, `inStock`, `condition`, `url`, `matchConfidence`, `fetchedAt`).
- Support `EBAY_MODE=mock|live` strictly at the **HTTP transport layer** (feeding realistic raw eBay Browse API JSON fixtures through the real normalizer) so local development and UI testing can proceed while awaiting eBay API approval without bypassing real parsing logic.
- Keep eBay API credentials strictly server-side (never bundled into the extension).

### Data
- Shared JSON schema / OpenAPI contract for `Offer` and `PriceLookupResponse`.
- Stateless in this slice (no database required yet).

## Acceptance Criteria
- [ ] Backend starts cleanly using documented env vars from `.env.example` and passes `GET /health`.
- [ ] eBay Browse API adapter obtains and reuses an OAuth token without re-authenticating on every request.
- [ ] `GET /api/prices` returns normalized Buy It Now (`New`) eBay offers sorted by lowest landed cost (`itemPrice + shippingPrice`).
- [ ] Extension displays live eBay results alongside the TCGplayer reference price with working external links.
- [ ] Delta vs. TCGplayer Market is accurately computed and visually highlighted when external landed cost is lower.
- [ ] API failures, rate limits, or missing credentials return clear, structured error states to the UI without hanging.
- [ ] End-to-end lookup verified against the live eBay Browse API (`EBAY_MODE=live`) once API credentials are active.

## Edge Cases & Pitfalls
- **Free shipping vs. unknown shipping:** Handle missing `shippingOptions` cleanly (flag as `Shipping unknown` rather than silently assuming `$0.00`).
- **Auctions vs. BIN:** Auctions frequently start at `$0.99`; strictly enforce `FIXED_PRICE`.
- **CORS / MV3 permissions:** Make backend requests from the background service worker (not the content script) and declare the backend host permission properly.
- **Sandbox vs. Production eBay keys:** Support configurable `EBAY_ENV=sandbox|production` since sandbox returns sparse test data.

## Dependencies
- [Slice 1](01-extension-shell-and-context-extraction.md) — Chrome Extension Shell & TCGplayer Page Context Extraction.
