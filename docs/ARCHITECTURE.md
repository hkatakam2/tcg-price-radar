# Architecture

TCG Price Radar is a **cross-marketplace price-lag detector** embedded into the TCGplayer Seller Portal workflow. It avoids scraping external marketplaces directly from the browser extension—which hits CORS restrictions, anti-bot walls, and exposes API keys—by splitting into a lightweight **Manifest V3 Chrome Extension** and a **thin Backend Aggregator**.

---

## 1. Anchor & Context Extraction

Every lookup starts from the page the user is already viewing:

- **Primary URL pattern:** `https://store.tcgplayer.com/admin/product/manage/<productId>` (e.g., `238746`)
- **Optional URL pattern (Slice 7):** `https://www.tcgplayer.com/product/<productId>/*`
- **Anchor ID:** `tcgplayer_product_id` extracted directly from the URL path.
- **Query hints:** `CategoryId` (e.g., `1` for MTG), `IsSealed` (`true`/`false`), `SetNameId`, `Rarity`.
- **DOM context (zero extra TCGplayer requests):** Product Name, Set Name, Category, Product Type, and displayed TCGplayer Market / Low prices.

---

## 2. Canonical Product Mapping Layer

External portals do not share TCGplayer's product IDs. Relying on raw title search alone repeatedly confuses single packs, booster boxes, collector boxes, bundles, cases, and non-English versions.

The backend maintains a canonical mapping record keyed by `tcgplayer_product_id`:

```json
{
  "tcgplayer_id": 238746,
  "category_id": 1,
  "title": "Modern Horizons 2 - Set Booster Box",
  "set_name": "Modern Horizons 2",
  "product_type": "set_booster_box",
  "is_sealed": true,
  "language": "en",
  "upc": "630509999999",
  "asin": "B08XXXXXX",
  "manapool_id": "mp_...",
  "verified_urls": {
    "ebay": null,
    "bestbuy": "https://www.bestbuy.com/...",
    "walmart": "https://www.walmart.com/...",
    "amazon": "https://www.amazon.com/dp/B08XXXXXX",
    "lgs": []
  },
  "match_source": "upc_verified",
  "updated_at": "2026-12-26T00:00:00Z"
}
```

### Matching Key Strategy by Platform

| Target Platform | Preferred Key | Fallback |
| :--- | :--- | :--- |
| **Mana Pool** | TCGplayer ID / MTG catalog ID | Normalized title match |
| **Best Buy / Walmart / Target / Amazon** | **UPC / GTIN** (and **ASIN** for Amazon) | Google Shopping title + product-type filter |
| **eBay (Buy It Now)** | Normalized query + negative keywords + price guardrails | Manual verified URL override |
| **LGS Sites (Shopify)** | Store search / product JSON feed | Manual verified URL override |

Users can always override an auto-match via a **"Fix Match"** control in the extension UI, saving the corrected UPC/ASIN/URL once for instant, accurate lookups going forward.

---

## 3. Tiered Data-Sourcing Strategy

Official APIs come first for speed, reliability, and compliance. Aggregators cover fragmented big-box and LGS inventory without brittle scrapers. Direct lightweight checks fill remaining high-value gaps.

### Tier 1 — Official APIs (Fast, Reliable)
- **eBay Browse API:** Filter to `FIXED_PRICE` (Buy It Now), condition `New`, sorted by `price + shipping`.
- **Mana Pool API:** Direct lookup for MTG inventory and pricing.
- **Best Buy Products API:** Direct UPC lookup with live online/store stock status.
- **Keepa API (Amazon):** Live Amazon / 3P Buy Box pricing, stock status, and historical context without fighting anti-bot challenges.

### Tier 2 — Aggregator API (Broad Retail Coverage)
- **Google Shopping API (SerpApi / DataForSEO / Oxylabs):** A single request returns live prices, stock indicators, and direct links across **Walmart**, **Target**, **Best Buy**, and major LGS sites simultaneously.

### Tier 3 — Targeted Direct Checks (High-Value LGS)
- Lightweight product JSON / feed checks for specific Shopify-based TCG stores (e.g., GameNerdz, Forge & Fire, Miniature Market) or other LGS portals underrepresented in Google Shopping.

---

## 4. Guardrails & Pricing Math

### Sealed-Product Filtering
Naive keyword searches mix incompatible SKUs. Queries and post-filters enforce:
- **Negative keywords** tuned to the detected product type (e.g., for a Booster Box: `-pack -single -empty -case -japanese -proxy -art`).
- **Condition & format rules:** `New` / Factory Sealed only; language matched (`English` default unless source product is non-English).
- **Out-of-stock handling:** Exclude or visually grey out OOS listings so stale MSRP pages never masquerade as live arbitrage deals.

### Outlier Warning
Any listing priced **below 40% of TCGplayer Market** (configurable) is flagged with a prominent warning badge (e.g., `Verify: Outlier`) instead of being trusted blindly as the best deal. This catches loose packs, damaged boxes, empty display boxes, or misclassified listings before a buyer commits.

### Landed Cost vs. Net Payout Math
Sticker price is misleading. Every comparison normalizes to **landed cost** and computes optional **net spread** after selling fees and outbound shipping:

```text
Source Landed Cost = Item Price + Shipping + Estimated Tax
TCGplayer Net Payout = TCGplayer Reference Price - Platform Fees - Payment Processing - Outbound Shipping
Net Spread = TCGplayer Net Payout - Source Landed Cost
Spread % = (Net Spread / Source Landed Cost) * 100
```

The UI surfaces both **Raw Delta vs. TCGplayer** (sticker/landed vs. TCGplayer Market/Low) and a toggle for **Show Net Spread (after TCG fees)**.

---

## 5. Performance & UX Design

- **Progressive streaming (SSE):** Fast sources (eBay, Mana Pool, Best Buy) arrive in ~300–600 ms and render immediately while slower aggregators finish streaming.
- **Short-TTL Redis caching:** Cache normalized source results for **5–15 minutes** per `tcgplayer_product_id` so switching browser tabs is instant and avoids burning API quota. Provide an explicit **Refresh** button to bypass cache.
- **2-second scanability:** Ranked table sorted by lowest landed cost with:
  - Source name & direct link
  - Landed price breakdown (`$114.99 + Free Ship`)
  - Delta / Net Spread (green highlight above user threshold)
  - Stock status & Match confidence (`In Stock · UPC Match` vs. `Title Match`)
  - Data freshness (`3m ago`)
- **CSS isolation:** Use Chrome's native **Side Panel API** (`chrome.sidePanel`) or an injected **Shadow DOM** drawer so TCGplayer admin page styles never conflict with the extension UI.

---

## 6. Deployment & Cloud Path (Local → AWS)

The backend is standardized on **Node.js/TypeScript** (matching `extension/`) and follows a **local-first, AWS-ready** progression:

- **Local development (Slices 2–4):** Run `backend/` directly on `localhost` with `.env` configuration for fast iteration. The server stays stateless, 100% env-var driven, and exposes `GET /health`.
- **Cloud deployment (Slice 4b):** Package `backend/` in a multi-stage `Dockerfile`, push to **Amazon ECR**, and run on **Amazon App Runner** (chosen over API Gateway + Lambda for native SSE streaming support and minimal ops). All API keys live in **AWS Secrets Manager**, and requests from the extension authenticate with an `X-API-Key` header.
- **Managed data stores (Slices 5–6):** Swap `DATABASE_URL` from local Docker Postgres to **AWS RDS Postgres** (Slice 5) and `REDIS_URL` from local Docker Redis to **AWS ElastiCache Redis** (Slice 6) with no application code changes.

