import type { Offer, ProductLanguage, ProductType } from '../types.js';
import { classifyProductType, detectLanguage, LANGUAGE_LABELS } from './classifier.js';

export interface GuardrailContext {
  sourceTitle: string;
  productType: ProductType;
  language: ProductLanguage;
  isSealed?: boolean;
  tcgMarketPrice?: number | null;
  outlierThresholdPct?: number;
}

const DEFAULT_OUTLIER_THRESHOLD_PCT = 40;

const BOX_TYPES = new Set<ProductType>([
  'booster_box',
  'collector_booster_box',
  'set_booster_box',
  'draft_booster_box',
  'play_booster_box',
]);

const SPECIFIC_BOX_TYPES = new Set<ProductType>([
  'collector_booster_box',
  'set_booster_box',
  'draft_booster_box',
  'play_booster_box',
]);

const NON_NEW_CONDITION_RE =
  /\b(?:used|open\s*box|for\s*parts|pre-?owned|damaged|acceptable|very\s*good|good)\b/i;

const DAMAGED_OR_EMPTY_RE =
  /\b(?:empty\s+(?:box|display|etb|tin|case)|box\s+only|box\s+break|no\s+packs|no\s+cards|opened|unsealed|repack(?:ed)?|proxy|proxies|custom\s+art|heavily\s+damaged|damaged\s+box)\b/i;

const MULTI_VARIATION_RE = /\b(?:choose\s+your|you\s+pick|pick\s+your|select\s+your)\b/i;

const DIGITAL_CODE_RE =
  /\b(?:online\s+code(?:s)?|code\s+card(?:s)?|ptcgo|tcg\s+live\s+code(?:s)?|sent\s+by\s+ebay\s+message)\b/i;

const ACCESSORY_PROTECTOR_RE =
  /\b(?:protector(?:s)?|acrylic\s+(?:case|box|display)|protective\s+case|uv\s+protect(?:or)?)\b/i;

const SOURCE_MENTIONS_PROTECTOR_RE = /\b(?:protector(?:s)?|acrylic)\b/i;

const SMALL_PACK_BOX_RE =
  /\b(?:hanger\s+box|box\s+of\s+[2-9]\b|(?:^|\s)[2-6]\s+booster\s+packs?\b)\b/i;

// Match multi-quantity patterns while avoiding false positives like "1 X 151 Elite Trainer Box".
const MULTI_QTY_OR_CASE_RE =
  /\b(?:sealed\s+case|master\s+case|case\s+of\s+\d+|\d+\s*[-\s]?\s*box(?:es)?\s*case|lot\s+of\s+\d+|set\s+of\s+\d+|(?:[2-9]|1\d|2[0-4])\s*x\b|(?<!\b1\s+)\bx\s*(?:[2-9]|1\d|2[0-4])\b|\b(?:[2-9]|\d{2,})\s+(?:booster\s+)?boxes\b)\b/i;

const NEGATED_PACK_RE =
  /\(\s*not\s+a\s+(?:single\s+)?(?:booster\s+)?pack\s*\)|\bnot\s+a\s+(?:single\s+)?(?:booster\s+)?pack\b/gi;

const SINGLE_PACK_EXPLICIT_RE =
  /\b(?:(?:1x?|one|single|loose)\s+(?:booster\s+)?pack|sleeved\s+booster(?:\s+pack)?|blister\s+pack|single\s+booster)\b/i;

const BOOSTER_PACK_RE = /\bbooster\s+pack\b/i;
const CONTAINER_RE = /\b(?:box|display|bundle|etb|elite\s+trainer|case)\b/i;
const ENGLISH_MARKER_RE = /\benglish\b/i;
const PROTECTIVE_CASE_RE = /\b(?:acrylic|protective|plastic|display\s+protector|uv)\s+case\b/gi;

function clampThreshold(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_OUTLIER_THRESHOLD_PCT;
  }
  return Math.min(99, Math.max(1, raw));
}

function getExcludeReason(offer: Offer, context: GuardrailContext): string | null {
  const title = offer.title.trim();

  // 1. Condition & empty/damaged/repack check (when looking up sealed products).
  if (context.isSealed !== false) {
    if (offer.condition && NON_NEW_CONDITION_RE.test(offer.condition)) {
      return `Condition not sealed/new (${offer.condition})`;
    }
    if (DAMAGED_OR_EMPTY_RE.test(title)) {
      return 'Empty, opened, repack, proxy, or damaged listing';
    }
  }

  // 2. Multi-variation / "Choose your set" listings.
  if (MULTI_VARIATION_RE.test(title)) {
    return 'Multi-variation / pick-your-item listing';
  }

  // 3. Digital / online code cards.
  if (DIGITAL_CODE_RE.test(title)) {
    return 'Digital / online code card listing';
  }

  // 4. Protector / acrylic case accessory-only listings.
  if (!SOURCE_MENTIONS_PROTECTOR_RE.test(context.sourceTitle) && ACCESSORY_PROTECTOR_RE.test(title)) {
    return 'Protector / accessory listing';
  }

  // 5. Language mismatch check.
  const listingLang = detectLanguage(title);
  if (context.language === 'en' && listingLang !== 'en') {
    return `Language mismatch (${LANGUAGE_LABELS[listingLang]})`;
  }
  if (context.language !== 'en') {
    if (listingLang !== 'en' && listingLang !== context.language) {
      return `Language mismatch (${LANGUAGE_LABELS[listingLang]})`;
    }
    if (listingLang === 'en' && ENGLISH_MARKER_RE.test(title)) {
      return 'Language mismatch (English)';
    }
  }

  // 6. Hanger boxes & small mini-pack boxes in Booster Box lookups.
  if (BOX_TYPES.has(context.productType) && SMALL_PACK_BOX_RE.test(title)) {
    return 'Small pack / hanger box listing';
  }

  // 7. Multi-quantity / case check (when source is not itself a case).
  if (context.productType !== 'case') {
    const withoutProtectiveCases = title.replace(PROTECTIVE_CASE_RE, ' ');
    if (MULTI_QTY_OR_CASE_RE.test(withoutProtectiveCases)) {
      return 'Case or multi-quantity listing';
    }
  }

  // 8. Single booster pack check (when source is a sealed box/container/deck/case).
  const isContainerTarget =
    BOX_TYPES.has(context.productType) ||
    context.productType === 'etb' ||
    context.productType === 'bundle' ||
    context.productType === 'commander_deck' ||
    context.productType === 'case';

  if (isContainerTarget) {
    const cleanedTitle = title.replace(NEGATED_PACK_RE, ' ');
    if (
      SINGLE_PACK_EXPLICIT_RE.test(cleanedTitle) ||
      (BOOSTER_PACK_RE.test(cleanedTitle) && !CONTAINER_RE.test(cleanedTitle))
    ) {
      return 'Single booster pack listing';
    }
  }

  // 9. Sealed product subtype mismatch.
  const listingType = classifyProductType(title, true);
  if (
    SPECIFIC_BOX_TYPES.has(context.productType) &&
    SPECIFIC_BOX_TYPES.has(listingType) &&
    listingType !== context.productType
  ) {
    return `Product type mismatch (${listingType.replace(/_/g, ' ')})`;
  }

  if (
    BOX_TYPES.has(context.productType) &&
    (listingType === 'etb' || listingType === 'bundle' || listingType === 'commander_deck')
  ) {
    return `Product type mismatch (${listingType.replace(/_/g, ' ')})`;
  }

  if (
    (context.productType === 'etb' ||
      context.productType === 'bundle' ||
      context.productType === 'commander_deck') &&
    listingType !== 'unknown' &&
    listingType !== context.productType
  ) {
    return `Product type mismatch (${listingType.replace(/_/g, ' ')})`;
  }

  return null;
}

function compareOffers(a: Offer, b: Offer): number {
  const rank = (offer: Offer): number => {
    if (offer.filterStatus === 'excluded') return 2;
    return offer.isOutlier ? 1 : 0;
  };

  const rankDiff = rank(a) - rank(b);
  if (rankDiff !== 0) return rankDiff;

  if (a.landedPrice !== b.landedPrice) {
    return a.landedPrice - b.landedPrice;
  }
  if (a.shippingUnknown !== b.shippingUnknown) {
    return a.shippingUnknown ? 1 : -1;
  }
  return a.itemPrice - b.itemPrice;
}

export function applyGuardrails(offers: Offer[], context: GuardrailContext): Offer[] {
  const thresholdPct = clampThreshold(context.outlierThresholdPct);
  const marketPrice =
    context.tcgMarketPrice !== undefined &&
    context.tcgMarketPrice !== null &&
    Number.isFinite(context.tcgMarketPrice) &&
    context.tcgMarketPrice > 0
      ? context.tcgMarketPrice
      : null;

  const processed = offers.map((offer): Offer => {
    const excludeReason = getExcludeReason(offer, context);
    if (excludeReason) {
      return {
        ...offer,
        filterStatus: 'excluded',
        excludeReason,
        isOutlier: false,
        outlierReason: null,
      };
    }

    let isOutlier = false;
    let outlierReason: string | null = null;
    if (marketPrice !== null && offer.landedPrice < marketPrice * (thresholdPct / 100)) {
      const pctOfMarket = Math.round((offer.landedPrice / marketPrice) * 100);
      isOutlier = true;
      outlierReason = `${pctOfMarket}% of TCG Market (< ${thresholdPct}% threshold)`;
    }

    return {
      ...offer,
      filterStatus: 'accepted',
      excludeReason: null,
      isOutlier,
      outlierReason,
    };
  });

  processed.sort(compareOffers);
  return processed;
}
