# Slice 7: Direct Shopify LGS Feeds & Public TCGplayer Product Page Support

**GitHub Issue:** [#7](https://github.com/hkatakam2/tcg-price-radar/issues/7)

## Goal
Fill the LGS blind spot by adding lightweight direct checks for **Shopify-based TCG storefronts** (e.g., GameNerdz, Forge & Fire, Miniature Market, or user-configured stores) that often lag TCGplayer spikes by hours or days—and extend the Chrome extension to also work on **public TCGplayer product pages** (`tcgplayer.com/product/*`), not just the Seller Portal.

## User-Visible Outcome
While browsing either the Seller Portal (`store.tcgplayer.com/admin/product/manage/<id>`) or the public storefront (`www.tcgplayer.com/product/<id>/...`), you see live in-stock prices from major LGS portals alongside big-box retail, eBay, Mana Pool, and Amazon.

## Scope

### Extension
- Add host permission and content script match pattern for `https://www.tcgplayer.com/product/*`.
- Implement public-page DOM extractor sharing the same `ProductContext` contract (extracting `productId` from `/product/<id>/...`, product name, set, category, sealed status, and Market/Lowest listing prices).
- Add store toggle list in extension settings allowing users to enable/disable individual LGS feeds.

### Backend
- Implement a configurable **Shopify LGS feed adapter** (Tier 3):
  - Config-driven store registry (`name`, `baseUrl`, `searchPath` / JSON endpoint, `shippingPolicyNote`, `freeShippingThreshold`, `enabled`).
  - Query store JSON/suggest/product endpoints politely with per-store timeouts and low concurrency.
  - Parse variant `price`, `available` (`in_stock` vs. `out_of_stock`), `title`, `url`, and `sku`/`barcode` (cross-check against canonical `upc` when exposed!).
  - Apply Slice 3 sealed-product guardrails to prevent pack/box/case mismatches.
- Respect `verified_urls.lgs` overrides from Slice 5 so a manually pinned LGS product URL checks that exact SKU directly.
- Add polite rate limiting / per-domain concurrency cap and descriptive User-Agent header.

### Data
- Store registry config (`config/lgs-stores.json` or Postgres table `lgs_stores`).
- Cross-match `variant.barcode` against `product_mappings.upc` when returned by Shopify JSON.

## Acceptance Criteria
- [ ] Extension extracts context cleanly on both `store.tcgplayer.com/admin/product/manage/<id>` and `www.tcgplayer.com/product/<id>/*`.
- [ ] Configured Shopify LGS stores return normalized, live offers with `in_stock` status and direct product links streaming into the same SSE table.
- [ ] When an LGS JSON response includes a matching barcode/UPC, `matchConfidence` is promoted to `upc`.
- [ ] Manually adding an LGS product URL in **Fix Match** checks that exact product directly.
- [ ] Failing, rate-limited, or blocked LGS stores degrade cleanly per store without impacting other results.
- [ ] Automated unit tests cover Shopify variant parsing, barcode matching, and public TCGplayer URL/DOM extraction.

## Edge Cases & Pitfalls
- **Multi-variant Shopify products:** A single Shopify product page can contain variants like `"1x Booster Box"` and `"Case of 6"`; parse the **variant** title and price, not just the parent product title.
- **Shipping thresholds:** Many LGS stores offer free shipping above e.g. `$150` or `$199` and flat shipping below; reflect `estimatedShipping` accurately or label the threshold clearly so landed cost isn't underestimated.
- **Storefront structure changes:** Not every LGS uses Shopify or keeps `/search/suggest.json` enabled; keep each store cleanly isolated behind config flags and disable/fallback gracefully on 403/404.
- **Duplicate coverage:** Deduplicate if the same LGS appears in both Tier 2 (Google Shopping) and Tier 3 (direct feed), preferring the higher-confidence direct feed.

## Dependencies
- [Slice 6](06-direct-retail-and-amazon-apis.md) — Direct Best Buy & Keepa (Amazon) APIs + Redis Caching.
