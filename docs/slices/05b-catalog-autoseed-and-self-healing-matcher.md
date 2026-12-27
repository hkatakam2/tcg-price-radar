# Slice 5b: Catalog Auto-Seeding, Consensus Enrichment & Self-Healing Matcher

**GitHub Issue:** [#16](https://github.com/hkatakam2/tcg-price-radar/issues/16)

## Goal
Make product matching and error recovery **automatic from day one** so users rarely need to type UPCs or URLs into the manual **Fix Match** drawer.

## User-Visible Outcome
Sealed products already have accurate UPC barcodes and Mana Pool IDs pre-loaded in Postgres from **TCGcsv** and **Mana Pool**. When you view an unseeded product, the system only trusts a barcode when multiple listings agree. If an auto-resolved barcode ever goes stale or returns only wrong-SKU/outlier listings, it automatically quarantines the bad barcode, heals back to clean title + guardrails results, and shows a subtle **`Auto-healed`** notice. Every offer row also includes a one-click **`✓ Verify`** button so locking in a good match takes one click instead of copy/paste.

## Declarative Acceptance Criteria (What the Final Result Looks Like)
- [ ] **Pre-seeded sealed catalog:** Running `npm run db:seed:catalog` fills Postgres with real sealed product mappings (`tcgplayer_id`, `title`, `set_name`, `product_type`, `upc`, `manapool_id`) from **TCGcsv** and **Mana Pool** without scraping TCGplayer directly, preserving leading zeros in UPCs.
- [ ] **Day-1 exact matches:** Opening a seeded sealed product displays its `UPC Match` / `Catalog Match` badge and UPC chip immediately on the very first lookup—with zero manual data entry.
- [ ] **Consensus auto-enrichment:** For unseeded products, the backend only auto-saves a GS1-valid UPC when **2+ independent observations** agree on the same barcode; additional valid reprint-wave UPCs are appended to `alt_upcs` instead of overwriting the primary UPC.
- [ ] **Automatic self-healing:** When an auto-resolved (non-user-verified) UPC returns **only** outlier/wrong-SKU listings, or returns **0 hits repeatedly** across UPC-capable sources, the backend automatically quarantines that UPC (`quarantined_upcs`), records a `self_heal` audit log entry, falls back to title + guardrails search (immediately in the same lookup for wrong-SKU/all-outlier cases), and emits a subtle **`Auto-healed`** notice in the side panel.
- [ ] **User overrides are always protected:** Fields marked `user_verified` are never overwritten or quarantined by catalog seeding, consensus enrichment, or self-healing.
- [ ] **One-click row verification:** Every non-verified, non-excluded offer row shows a compact **`✓ Verify`** button that saves that listing's verified store URL (and Amazon ASIN if present) in a single click without wiping unrelated fields—leaving **Fix Match** strictly as an advanced fallback.

## Scope
### Backend
- Migration `backend/db/migrations/002_self_healing_fields.sql` adding `quarantined_upcs`, `upc_zero_hits`, `last_healed_at`, `last_heal_reason`, and `catalog_source`.
- Catalog seeder (`backend/src/mappings/catalogSeeder.ts` + `backend/scripts/seedCatalog.ts`) fetching sealed products from **TCGcsv** and merging `tcgplayer_product_id → product_id` from **Mana Pool `/products/sealed`**.
- Consensus enrichment and automatic self-healing engine (`backend/src/mappings/selfHealing.ts`) wired into `orchestrator.ts` and `app.ts`, emitting `mapping_healed` SSE events and immediately re-running affected adapters on wrong-SKU/all-outlier heals.

### Extension
- Handle `mapping_healed` SSE events and show a subtle **`Auto-healed`** notice banner below Product Identity.
- Add a one-click **`✓ Verify`** button on every non-verified, non-excluded offer row.

## Dependencies
- [Slice 5](05-canonical-mapping-db-and-upc-resolution.md) — Canonical Product Mapping DB, UPC Resolution & "Fix Match" UI.
