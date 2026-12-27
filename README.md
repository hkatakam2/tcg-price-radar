# TCG Price Radar

A Chrome extension (Manifest V3) and thin backend aggregator for detecting **cross-marketplace TCG price lag** directly on TCGplayer product pages.

When a buyout or spike hits TCGplayer—for example, while viewing a sealed product at:

```text
https://store.tcgplayer.com/admin/product/manage/238746?OnlyMyInventory=true&CategoryId=1&SetNameId=0&Rarity=0&IsSealed=true&DidSearch=true
```

**TCG Price Radar** surfaces live, landed prices and in-stock status from external portals (**Mana Pool**, **eBay Buy It Now**, **Best Buy**, **Walmart**, **Target**, **Amazon**, and major **LGS storefronts**) right beside the page you are already looking at.

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph Chrome["Chrome Extension (MV3)"]
        CS["Content Script<br/>Extract productId & DOM context"]
        UI["Side Panel / Shadow DOM<br/>Ranked landed-cost table"]
        SW["Background Service Worker<br/>Streams SSE updates"]
    end

    subgraph Backend["Backend Aggregator"]
        API["HTTP + SSE API<br/>(Node.js / TypeScript)"]
        MATCH["Product Mapping &<br/>Match Resolver"]
        CACHE["Redis Cache<br/>(5-15m TTL)"]
        DB["Postgres DB<br/>(tcgplayer_id -> UPC/ASIN/URLs)"]
    end

    subgraph Sources["Tiered Data Sources"]
        T1["Tier 1: Official APIs<br/>eBay Browse, Mana Pool,<br/>Best Buy, Keepa (Amazon)"]
        T2["Tier 2: Aggregator API<br/>Google Shopping (SerpApi /<br/>DataForSEO / Oxylabs)"]
        T3["Tier 3: Direct Checks<br/>Shopify LGS Feeds"]
    end

    CS --> SW
    SW <--> UI
    SW <--> API
    API <--> CACHE
    API <--> MATCH
    MATCH <--> DB
    API --> T1
    API --> T2
    API --> T3
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design, canonical mapping schema, guardrails, and landed-cost vs. net payout math.

---

## Planned Stack

| Layer | Planned Technology |
| :--- | :--- |
| **Extension** | Chrome Extension Manifest V3, TypeScript, Side Panel API (or Shadow DOM overlay) |
| **Backend** | Thin API service (Node.js/TypeScript) with Server-Sent Events (SSE), containerized for AWS App Runner |
| **Persistence** | Postgres (local Docker / AWS RDS) for canonical product mappings (`tcgplayer_id` → UPC, ASIN, Mana Pool ID, verified URLs) |
| **Cache** | Redis (local Docker / AWS ElastiCache) with 5–15 minute TTL per `tcgplayer_product_id` + manual refresh override |
| **Cloud Hosting** | AWS (ECR + App Runner for API/SSE, Secrets Manager for API keys) |

---

## Vertical Slice Roadmap

Each slice is designed to ship an end-to-end, user-visible capability you can test right in Chrome on a real TCGplayer product page.

| Slice | Title | Doc | Issue | Focus |
| :---: | :--- | :--- | :---: | :--- |
| 1 | Chrome Extension Shell & TCGplayer Page Context Extraction | [01-extension-shell-and-context-extraction.md](docs/slices/01-extension-shell-and-context-extraction.md) | [#1](https://github.com/hkatakam2/tcg-price-radar/issues/1) | MVP Foundation |
| 2 | Thin Backend API & Live eBay Buy-It-Now Comparison | [02-backend-api-and-ebay-live-lookup.md](docs/slices/02-backend-api-and-ebay-live-lookup.md) | [#2](https://github.com/hkatakam2/tcg-price-radar/issues/2) | First Live Source |
| 3 | Sealed-Product Guardrails & Net Spread Calculator | [03-sealed-outlier-filtering-and-spread-math.md](docs/slices/03-sealed-outlier-filtering-and-spread-math.md) | [#3](https://github.com/hkatakam2/tcg-price-radar/issues/3) | Signal Quality |
| 4 | Multi-Source Aggregation (Mana Pool + Big-Box/LGS via Google Shopping) with SSE Streaming | [04-manapool-and-google-shopping-aggregator.md](docs/slices/04-manapool-and-google-shopping-aggregator.md) | [#4](https://github.com/hkatakam2/tcg-price-radar/issues/4) | Multi-Portal MVP |
| 4b | AWS Cloud Deployment & API Key Protection | [04b-aws-cloud-deployment.md](docs/slices/04b-aws-cloud-deployment.md) | [#9](https://github.com/hkatakam2/tcg-price-radar/issues/9) | Cloud Hosting (AWS) |
| 5 | Canonical Product Mapping DB, UPC Resolution & "Fix Match" UI | [05-canonical-mapping-db-and-upc-resolution.md](docs/slices/05-canonical-mapping-db-and-upc-resolution.md) | [#5](https://github.com/hkatakam2/tcg-price-radar/issues/5) | Accuracy (V2) |
| 5b | Catalog Auto-Seeding, Consensus Enrichment & Self-Healing Matcher | [05b-catalog-autoseed-and-self-healing-matcher.md](docs/slices/05b-catalog-autoseed-and-self-healing-matcher.md) | [#16](https://github.com/hkatakam2/tcg-price-radar/issues/16) | Auto-Match & Self-Heal |
| 6 | Direct Best Buy & Keepa (Amazon) APIs + Redis Caching | [06-direct-retail-and-amazon-apis.md](docs/slices/06-direct-retail-and-amazon-apis.md) | [#6](https://github.com/hkatakam2/tcg-price-radar/issues/6) | Speed & Coverage (V2) |
| 7 | Direct Shopify LGS Feeds & Public TCGplayer Product Page Support | [07-shopify-lgs-feeds-and-public-storefront.md](docs/slices/07-shopify-lgs-feeds-and-public-storefront.md) | [#7](https://github.com/hkatakam2/tcg-price-radar/issues/7) | LGS Depth (V3) |
| 8 | Watchlist & Automated Price-Lag Alerts | [08-watchlist-and-price-lag-alerts.md](docs/slices/08-watchlist-and-price-lag-alerts.md) | [#8](https://github.com/hkatakam2/tcg-price-radar/issues/8) | Proactive Alerts (V3) |

---

## Development Status

[Slice 1](docs/slices/01-extension-shell-and-context-extraction.md), [Slice 2](docs/slices/02-backend-api-and-ebay-live-lookup.md), [Slice 3](docs/slices/03-sealed-outlier-filtering-and-spread-math.md), [Slice 4](docs/slices/04-manapool-and-google-shopping-aggregator.md), [Slice 5](docs/slices/05-canonical-mapping-db-and-upc-resolution.md), and [Slice 5b](docs/slices/05b-catalog-autoseed-and-self-healing-matcher.md) are implemented across `extension/` and `backend/`. Next up is [Slice 4b](docs/slices/04b-aws-cloud-deployment.md) (AWS Cloud Deployment, Issue [#9](https://github.com/hkatakam2/tcg-price-radar/issues/9)) or [Slice 6](docs/slices/06-direct-retail-and-amazon-apis.md) (Direct Best Buy & Keepa APIs + Redis Caching, Issue [#6](https://github.com/hkatakam2/tcg-price-radar/issues/6)).

### Workflow

- **Single source of truth:** Detailed specs live in `docs/slices/`. GitHub Issues stay lightweight, linking to the slice doc with its acceptance checklist.
- **Trunk-Based Development (Slice 2+):** Work on short-lived feature branches (`feat/...`, `fix/...`, `chore/...`), open a PR to `main`, wait for CI checks, verify in Chrome when applicable, then **Squash and merge**.
