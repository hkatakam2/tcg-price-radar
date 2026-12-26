# Slice 8: Watchlist & Automated Price-Lag Alerts

**GitHub Issue:** [#8](https://github.com/hkatakam2/tcg-price-radar/issues/8)

## Goal
Turn the tool from reactive (only checking when you open a tab) to proactive: let you **watch** products you suspect are about to spike, track periodic price snapshots, and receive instant **Discord or Telegram alerts** when TCGplayer moves up while another portal is still lagging below your target spread.

## User-Visible Outcome
While viewing a product in Chrome, clicking **"Watch"** adds it to your watchlist with a target spread threshold (e.g., `≥ 15% net spread` or `≥ $20 profit`). When a background poll detects an in-stock lagging listing meeting your threshold, you receive a concise alert message with the source, landed cost, TCGplayer reference price, net spread, and direct buy link.

## Scope

### Extension
- Add a **"Watch / Watching"** button in the product header with quick threshold popover (`minSpreadUsd`, `minSpreadPct`, `maxSourcePrice`, `pollIntervalMinutes`).
- Add a compact **Watchlist** tab/view inside the Side Panel showing watched items, last checked timestamp, best current spread, and quick edit/remove controls.
- Display recent alert history per watched item.

### Backend
- Add Postgres tables:
  - `watchlist_items` (`id`, `tcgplayer_id` FK, `min_spread_usd`, `min_spread_pct`, `max_source_price`, `poll_interval_minutes`, `is_active`, `last_checked_at`, `created_at`).
  - `price_snapshots` (`id`, `tcgplayer_id`, `source`, `merchant_name`, `tcg_reference_price`, `landed_price`, `in_stock`, `offer_url`, `captured_at`).
  - `alert_events` (`id`, `watchlist_item_id`, `offer_fingerprint`, `channel`, `status`, `sent_at`, `payload`).
- Add REST endpoints for watchlist CRUD:
  - `GET /api/watchlist`
  - `POST /api/watchlist`
  - `PATCH /api/watchlist/:id`
  - `DELETE /api/watchlist/:id`
- Add background scheduler/worker (cron or queue runner) that:
  - Polls active watched items on their interval using the existing source aggregator pipeline.
  - Records snapshots in `price_snapshots`.
  - Evaluates net spread rules (reusing Slice 3 math), ignores `out_of_stock` and unverified `isOutlier` items by default.
  - Deduplicates alerts using an `offer_fingerprint` + cooldown window (e.g., don't spam the same listing every poll).
- Implement notification webhook adapters for **Discord** and/or **Telegram** (configurable via `.env`).

### Data
- Postgres migrations for `watchlist_items`, `price_snapshots`, and `alert_events`.
- Deduplication fingerprint rule: hash of `(tcgplayer_id, source, canonical_url, rounded_price_bucket)`.

## Acceptance Criteria
- [ ] Clicking **Watch** on a TCGplayer page persists the item and threshold rules in Postgres and reflects immediately in the Watchlist view.
- [ ] Background worker polls due watchlist items, records `price_snapshots`, and updates `last_checked_at`.
- [ ] An in-stock, non-outlier offer meeting the configured spread threshold triggers a formatted Discord/Telegram notification with direct link and spread breakdown.
- [ ] Alert cooldown/deduplication prevents duplicate spam for the same unchanged listing across consecutive polls.
- [ ] Disabling or removing a watched item stops polling and alerting it immediately.

## Edge Cases & Pitfalls
- **Alert fatigue from outliers:** Never fire automated alerts on `isOutlier: true` offers by default—require manual verification or an explicit opt-in toggle.
- **TCGplayer reference price staleness:** Since background polls run without an open Chrome tab, define how `tcg_reference_price` is refreshed (e.g., last seen DOM price vs. optional authorized TCGplayer/pricing feed) and clearly label its age in alert messages.
- **API quota budget:** Enforce a configurable maximum polls-per-hour ceiling and stagger watched items so background polling never blows through paid Google Shopping or Keepa quotas.
- **Webhook failures:** Retry transient webhook errors with backoff and record delivery status in `alert_events`.

## Dependencies
- [Slice 7](07-shopify-lgs-feeds-and-public-storefront.md) — Direct Shopify LGS Feeds & Public TCGplayer Product Page Support.
