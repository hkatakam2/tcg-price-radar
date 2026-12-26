# Slice 6: Direct Best Buy & Keepa (Amazon) APIs + Redis Caching

**GitHub Issue:** [#6](https://github.com/hkatakam2/tcg-price-radar/issues/6)

## Goal
Upgrade retail speed, reliability, and coverage by adding direct Tier 1 integrations for **Best Buy Products API** (via UPC) and **Keepa API** (for Amazon Buy Box / 3P price and stock without bot blocks), and add **Redis caching** (5–15 minute TTL) so flipping back and forth between tabs is instant and protects API quota.

## User-Visible Outcome
Products with a mapped UPC/ASIN return direct **Best Buy** (with live online/store stock status) and **Amazon (via Keepa)** Buy Box pricing within hundreds of milliseconds. Revisiting the same product tab within the cache window loads instantly showing e.g. `Cached · 3m ago`, while **Refresh** forces a live re-fetch.

## Scope

### Extension
- Display cache state & freshness badge (`Live` vs. `Cached · 4m ago`) in the panel header.
- Wire **Refresh** button to pass `?refresh=true`, bypassing Redis cache for an immediate live fetch.
- Render Best Buy and Amazon offers distinctly with stock indicators (e.g., `Online: In Stock`, `3P Buy Box`).
- Optionally show compact Amazon 30-day average/low context from Keepa on the Amazon row tooltip or subtext.

### Backend
- Implement **Best Buy Products API adapter** (Tier 1):
  - Query directly by `upc` when available (exact SKU match, `matchConfidence: "upc"`).
  - Return regular/sale price, `onlineAvailability`, and direct Best Buy product URL.
  - Gracefully skip with informative status when no UPC is mapped yet.
- Implement **Keepa API adapter** (Tier 1 for Amazon):
  - Query by `asin` when mapped, or fallback to UPC lookup to resolve ASIN (and backfill `product_mappings.asin` only if empty/unverified).
  - Parse current Amazon/3P New Buy Box price + shipping, out-of-stock status, and optional 30-day stats.
  - Respect Keepa token-bucket rate limits and log remaining token count.
- Add **Redis caching layer**:
  - Cache normalized results per `tcgplayer_product_id` (and optionally per source adapter so fast sources can expire independently if desired).
  - Configurable TTL (default 10 minutes, within 5–15m recommended window).
  - In-flight request coalescing / deduplication so opening 2 tabs of the same product doesn't trigger duplicate paid API calls.
  - Support `refresh=true` bypass and cache invalidation when a user updates a mapping via Slice 5's `PUT /api/products/:tcgplayerId/mapping`.

### Data
- Redis key schema: `price_radar:v1:<tcgplayerId>:<source>` storing normalized offers, `fetchedAt`, and source latency/error metadata.
- Update `.env.example` with `BESTBUY_API_KEY`, `KEEPA_API_KEY`, `REDIS_URL`, `CACHE_TTL_SECONDS`.
- `REDIS_URL` supports both local Docker Redis and **AWS ElastiCache Redis** with no code changes.

## Acceptance Criteria
- [ ] Best Buy Products API returns live price and stock status for a product with a mapped UPC.
- [ ] Keepa API returns current Amazon/3P Buy Box price and stock status for a product with a mapped ASIN/UPC without scraping Amazon HTML.
- [ ] Second lookup for the same `tcgplayer_product_id` within TTL returns instantaneously from Redis and reports accurate `fetchedAt` age.
- [ ] Clicking **Refresh** bypasses Redis and updates the cached entry with fresh live data.
- [ ] Updating a mapping via **Fix Match** automatically invalidates the Redis cache for that product.
- [ ] Two simultaneous requests for the same uncached `tcgplayer_product_id` coalesce instead of double-billing API providers.

## Edge Cases & Pitfalls
- **Keepa price units & `-1` sentinel:** Keepa encodes prices in cents and uses `-1` for out-of-stock/unavailable—explicitly treat `-1` as `out_of_stock`, never as `-$0.01` or `$0.00`.
- **Keepa token exhaustion:** Handle low/zero token responses gracefully with retry-after metadata instead of crashing the stream.
- **Caching transient errors:** Never cache 5xx errors or timeouts for the full 10-minute TTL (skip caching errors or use a very short 30s negative cache).
- **Duplicate Best Buy entries:** When both direct Best Buy API and Google Shopping return Best Buy, deduplicate in the UI by preferring the higher-confidence direct Tier 1 result.

## Dependencies
- [Slice 5](05-canonical-mapping-db-and-upc-resolution.md) — Canonical Product Mapping DB, UPC Resolution & "Fix Match" UI.
