# Slice 5: Canonical Product Mapping DB, UPC Resolution & "Fix Match" UI

**GitHub Issue:** [#5](https://github.com/hkatakam2/tcg-price-radar/issues/5)

## Goal
Replace fragile title-only matching with a persistent **Canonical Product Mapping Layer** in Postgres keyed by `tcgplayer_product_id` (`upc`, `asin`, `manapool_id`, `verified_urls`), giving ~99% matching accuracy on sealed retail SKUs and letting the user permanently fix any bad auto-match in one click.

## User-Visible Outcome
The first time you view a product like `238746`, the backend resolves and stores its UPC/ASIN/catalog IDs. Every subsequent view shows `UPC Match` or `Verified` badges instantly. If an auto-match is ever wrong, clicking **"Fix Match"** lets you paste the correct UPC, ASIN, or marketplace URL once and immediately refreshes results.

## Scope

### Extension
- Display match confidence badges on each offer and in the product header: `UPC Match`, `Catalog Match`, `Verified URL`, or `Title Match`.
- Add a **"Fix Match"** modal/drawer action allowing the user to view and edit:
  - `upc` / GTIN (with format validation)
  - `asin` (Amazon 10-character ID)
  - `manapool_id`
  - `verified_urls` overrides (per portal: Best Buy, Walmart, Amazon, eBay query/URL, LGS URLs)
  - `product_type` & `language`
- On saving an override, call `PUT /api/products/:tcgplayerId/mapping` and immediately re-run the live lookup.

### Backend
- Add Postgres schema & migrations for `product_mappings` keyed by `tcgplayer_id`:
  - `tcgplayer_id` (PK), `category_id`, `title`, `set_name`, `product_type`, `is_sealed`, `language`, `upc`, `asin`, `manapool_id`, `verified_urls` (JSONB), `match_source` (`auto` | `upc_resolved` | `user_verified`), `updated_at`.
- Implement mapping resolution middleware:
  1. Look up existing mapping by `tcgplayer_id`.
  2. When missing, create a baseline record and attempt best-effort UPC/GTIN/catalog enrichment (from returned catalog APIs or Google Shopping metadata).
  3. Pass resolved identifiers (`upc`, `asin`, `manapool_id`, `verified_urls`) to all source adapters so they prefer exact-ID queries over text search.
- Add REST endpoints:
  - `GET /api/products/:tcgplayerId/mapping`
  - `PUT /api/products/:tcgplayerId/mapping`
  - `DELETE /api/products/:tcgplayerId/mapping/:field` (optional reset to auto-match)
- Add validation for UPC-A (12 digits), EAN-13 (13 digits), GTIN-14, and ASIN formats (plus check-digit validation for UPC/EAN).

### Data
- Postgres migration script (`product_mappings` table + optional `mapping_audit_log` to track manual overrides).
- Seed/import script helper (optional CSV/JSON import for known `tcgplayer_id -> upc` lists).
- `DATABASE_URL` supports both local Docker Postgres and **AWS RDS Postgres** with no code changes.

## Acceptance Criteria
- [ ] Postgres stores and retrieves canonical mappings keyed by `tcgplayer_product_id` across backend restarts.
- [ ] Source adapters consume resolved `upc`, `asin`, `manapool_id`, and `verified_urls` when present instead of falling back to naive title search.
- [ ] User can open **Fix Match** in the extension, save a UPC/ASIN/URL override, and see the refreshed results immediately reflect `Verified` / `UPC Match`.
- [ ] Invalid UPC/EAN check digits or malformed URLs show clear inline validation errors.
- [ ] Overwriting a field does not wipe out unrelated verified fields on the same product mapping.

## Edge Cases & Pitfalls
- **Multiple UPCs for reprints/waves:** Some sealed products have region or reprint UPC variants; allow storing a primary `upc` now while leaving schema room for `alt_upcs` later.
- **Dirty auto-enrichment:** Never overwrite a `user_verified` field with an automated lookup result—manual overrides always win.
- **Leading zeros in UPCs:** Store `upc` as `TEXT` (never integer) so leading zeros (e.g., `0...`) are preserved.

## Dependencies
- [Slice 4](04-manapool-and-google-shopping-aggregator.md) — Multi-Source Aggregation (Mana Pool + Big-Box/LGS via Google Shopping) with SSE Streaming.
