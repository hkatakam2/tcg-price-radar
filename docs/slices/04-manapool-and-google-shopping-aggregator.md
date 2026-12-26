# Slice 4: Multi-Source Aggregation (Mana Pool + Big-Box/LGS via Google Shopping) with SSE Streaming

**GitHub Issue:** [#4](https://github.com/hkatakam2/tcg-price-radar/issues/4)

## Goal
Expand beyond eBay to deliver the core multi-portal MVP: add **Mana Pool** (Tier 1 TCG-native API) and a **Google Shopping aggregator** (Tier 2 API via SerpApi, DataForSEO, or Oxylabs) covering **Walmart**, **Best Buy**, **Target**, and major **LGS storefronts** in a single integration—and stream results progressively via **Server-Sent Events (SSE)** so fast APIs render immediately.

## User-Visible Outcome
Opening a TCGplayer product page shows **eBay BIN**, **Mana Pool**, **Walmart**, **Best Buy**, **Target**, and LGS offers populating live into a single ranked table as each provider responds (fast sources in ~300–600 ms without waiting for the slowest). Out-of-stock big-box items are filtered or greyed out so stale MSRP listings don't look like fake deals.

## Scope

### Extension
- Upgrade background service worker & UI to consume the backend SSE endpoint (`GET /api/prices/stream`).
- Display per-source loading/status pills (e.g., `eBay: 4 offers · 420ms`, `Mana Pool: loading...`, `Google Shopping: error/timeout`).
- Re-sort the ranked table dynamically as new offers stream in, preserving smooth scanability (no jarring flicker).
- Filter out **Out of Stock** items by default with a toggle to show greyed-out OOS listings.
- Display source **freshness** (`just now`, `2m ago`) and **match confidence** badge (`Title Match` vs. `Catalog Match`).

### Backend
- Define a pluggable `PriceSourceAdapter` interface so every marketplace runs concurrently with independent timeout, retry/abort, and error isolation.
- Implement **Mana Pool API adapter** (Tier 1) querying matching MTG products and normalizing price, shipping, stock, and direct product URL.
- Implement **Google Shopping aggregator adapter** (Tier 2) using a pluggable provider client (e.g., SerpApi / DataForSEO / Oxylabs):
  - Map merchant names cleanly (`Walmart`, `Best Buy`, `Target`, `Amazon`, or specific LGS names).
  - Extract item price, shipping (if present), stock availability, and merchant URL.
  - Apply Slice 3 sealed-product guardrails and outlier detection to every aggregated result.
- Add **SSE endpoint** (`GET /api/prices/stream`) emitting typed events: `source_started`, `source_results`, `source_error`, `complete`.
- Emit per-source latency metrics in events and logs.

### Data
- Standardized SSE event payload schema.
- Extended `Offer` fields: `merchantName`, `sourceGroup` (`marketplace` | `big_box` | `lgs`), `stockStatus` (`in_stock` | `out_of_stock` | `unknown`), `latencyMs`.

## Acceptance Criteria
- [ ] Backend executes eBay, Mana Pool, and Google Shopping adapters concurrently with per-adapter timeouts (slow/failing provider does not block others).
- [ ] `GET /api/prices/stream` emits fast Tier 1 results before slower Tier 2 results finish.
- [ ] Extension renders streamed results live into a single table sorted by lowest landed cost (or highest net spread when toggled).
- [ ] Out-of-stock listings are hidden by default and visibly greyed out when "Show Out of Stock" is toggled on.
- [ ] Per-source status indicators clearly show which portals responded, returned 0 results, timed out, or errored.
- [ ] Reusing Slice 3 guardrails filters false-positive packs/cases/non-English items across all new sources.

## Edge Cases & Pitfalls
- **Google Shopping merchant URLs:** Some aggregators return redirect/tracking URLs instead of direct merchant URLs; resolve or preserve direct links cleanly.
- **Unknown stock status:** Some merchants don't explicitly advertise `in_stock`; distinguish `unknown` from confirmed `out_of_stock` so valid listings aren't dropped unnecessarily.
- **API cost control:** Google Shopping APIs are billed per query; ensure navigating quickly away or aborting the SSE stream cancels pending requests where supported, and avoid duplicate concurrent lookups for the same `productId`.
- **Category mismatch:** Mana Pool is MTG-focused; skip calling Mana Pool automatically when `CategoryId` is not MTG (e.g., Pokémon or One Piece) and indicate `N/A for category`.

## Dependencies
- [Slice 3](03-sealed-outlier-filtering-and-spread-math.md) — Sealed-Product Guardrails & Net Spread Calculator.
