# Slice 3: Sealed-Product Guardrails & Net Spread Calculator

**GitHub Issue:** [#3](https://github.com/hkatakam2/tcg-price-radar/issues/3)

## Goal
Eliminate noisy false-positive deals on sealed products (e.g., `$5` single booster packs showing up under a `$150` booster box lookup) and give sellers real profitability math using **net payout vs. landed cost** instead of misleading sticker prices.

## User-Visible Outcome
When looking at a sealed booster box, loose packs/empty boxes/cases/wrong-language listings are automatically excluded, suspiciously cheap listings (<40% of TCG Market) display a prominent **Verify: Outlier** warning badge, and a toggle switches the table between **Raw Delta** and **Net Spread (after TCG fees, shipping, and tax)**.

## Scope

### Extension
- Add a **"Show Net Spread (after TCG fees)"** toggle in the summary bar.
- Add compact settings for user assumptions (persisted in `chrome.storage.sync`):
  - TCGplayer selling fee % (configurable default)
  - Payment processing fee % + fixed fee
  - Estimated outbound shipping cost ($)
  - Estimated buyer sales tax % (optional, defaults to 0% or user rate)
  - Target minimum spread highlight threshold (% or $)
  - Outlier warning threshold (default `40%` of TCG Market)
- Render warning badge (`Verify: Outlier`) for offers below the threshold, and a toggle to show/hide filtered-out listings for debugging/verification.

### Backend
- Add product-type classifier (`booster_box`, `collector_booster_box`, `set_booster_box`, `draft_booster_box`, `play_booster_box`, `bundle`, `commander_deck`, `single_pack`, `case`, `etb`, `unknown`).
- Add query builder generating targeted negative keywords based on product type and language:
  - Example for a Booster Box: `-pack -booster pack -single -empty -box only -case -japanese -jp -korean -chinese -proxy -repack -damaged`.
- Add post-fetch filter pipeline checking title tokens, language markers, condition (`New` / sealed), and price-band ratio vs. `tcgMarketPrice`.
- Mark suspicious offers with `isOutlier: true` and `outlierReason` instead of silently trusting them as the top deal.
- Add unit tests covering representative sealed MTG/Pokémon titles and tricky false-positive listings.

### Data
- Extend `Offer` schema with `isOutlier`, `outlierReason`, `filterStatus` (`accepted` | `excluded`), and `excludeReason`.
- Fee/tax calculation settings model (`SpreadConfig`).

## Acceptance Criteria
- [ ] For a Booster Box lookup, single packs, empty boxes, full cases, repacks, and non-English listings are automatically excluded (and inspectable via a "Show filtered" toggle).
- [ ] Any remaining listing priced below 40% of `tcgMarketPrice` (configurable) is flagged with a visible `Verify: Outlier` warning badge.
- [ ] Toggling **Show Net Spread** recalculates spread as `(TCGplayer Net Payout) - (Source Landed Cost)` across every row instantly.
- [ ] User fee, shipping, tax, and threshold settings persist across browser restarts.
- [ ] Automated unit tests cover product-type detection, negative keyword rules, outlier flagging, and spread math edge cases.

## Edge Cases & Pitfalls
- **Over-aggressive negative keywords:** Avoid filtering out legitimate titles like `"1x Booster Box - Factory Sealed (NOT a pack)"` or `"Play Booster Display"`—validate both query exclusions and post-fetch regex checks carefully.
- **No TCGplayer Market price available:** When `tcgMarketPrice` is missing/zero, skip percentage-based outlier flagging and show a neutral notice rather than dividing by zero.
- **Legitimate Japanese products:** If the source TCGplayer product itself is Japanese/non-English, do not apply `-japanese` / `-jp` exclusions.
- **Multi-quantity listings:** Flag titles containing `"case of 6"`, `"lot of"`, `"x2"`, etc., so bulk pricing isn't confused with single-box pricing.

## Dependencies
- [Slice 2](02-backend-api-and-ebay-live-lookup.md) — Thin Backend API & Live eBay Buy-It-Now Comparison.
