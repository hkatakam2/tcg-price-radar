import type { ProductLanguage, ProductType } from '../types.js';

export const LANGUAGE_LABELS: Record<ProductLanguage, string> = {
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  ru: 'Russian',
};

const LANGUAGE_PATTERNS: ReadonlyArray<{ lang: ProductLanguage; pattern: RegExp }> = [
  { lang: 'ja', pattern: /\b(?:japanese|japan|jpn|jp)\b|[\u3040-\u30ff]/i },
  { lang: 'ko', pattern: /\b(?:korean|kor|kr)\b|[\uac00-\ud7af]/i },
  {
    lang: 'zh',
    pattern: /\b(?:chinese|s-chinese|t-chinese|simplified\s+chinese|traditional\s+chinese|cn)\b/i,
  },
  { lang: 'de', pattern: /\b(?:german|deutsch)\b/i },
  { lang: 'fr', pattern: /\b(?:french|francais|français)\b/i },
  { lang: 'es', pattern: /\b(?:spanish|espanol|español)\b/i },
  { lang: 'it', pattern: /\b(?:italian|italiano)\b/i },
  { lang: 'pt', pattern: /\b(?:portuguese|portugues|português)\b/i },
  { lang: 'ru', pattern: /\brussian\b/i },
];

const PROTECTIVE_CASE_RE = /\b(?:acrylic|protective|plastic|display\s+protector|uv)\s+case\b/gi;
const SEALED_CASE_RE =
  /\b(?:sealed\s+case|master\s+case|display\s+case|booster\s+box\s+case|case\s+of\s+\d+|\d+\s*box(?:es)?\s*case)\b/i;

const COLLECTOR_BOX_RE = /\bcollector\s+booster\s+(?:box|display)\b|\bcollector\s+box\b(?!\s+pack)/i;
const SET_BOX_RE = /\bset\s+booster\s+(?:box|display)\b/i;
const DRAFT_BOX_RE = /\bdraft\s+booster\s+(?:box|display)\b/i;
const PLAY_BOX_RE = /\bplay\s+booster\s+(?:box|display)\b/i;
const ETB_RE = /\b(?:elite\s+trainer\s+box|etb)\b/i;
const BOOSTER_BOX_RE = /\b(?:booster\s+(?:box|display)|display\s+box)\b/i;
const BUNDLE_RE = /\b(?:booster\s+bundle|gift\s+bundle|fat\s+pack|bundle)\b/i;
const COMMANDER_DECK_RE = /\b(?:commander\s+deck|edh\s+deck|precon\s+deck)\b/i;
const SINGLE_PACK_RE =
  /\b(?:booster\s+pack|single\s+pack|sleeved\s+booster|blister\s+pack|collector\s+booster\s+pack|set\s+booster\s+pack|draft\s+booster\s+pack|play\s+booster\s+pack)\b/i;

export function detectLanguage(title: string): ProductLanguage {
  const normalized = title.trim();
  if (!normalized) return 'en';

  for (const { lang, pattern } of LANGUAGE_PATTERNS) {
    if (pattern.test(normalized)) {
      return lang;
    }
  }
  return 'en';
}

export function classifyProductType(title: string, isSealed?: boolean): ProductType {
  if (isSealed === false) {
    return 'unknown';
  }

  const normalized = title.trim();
  if (!normalized) return 'unknown';

  // Ignore acrylic/protective cases so they aren't misclassified as sealed master cases.
  const withoutProtectiveCases = normalized.replace(PROTECTIVE_CASE_RE, ' ');
  if (SEALED_CASE_RE.test(withoutProtectiveCases)) {
    return 'case';
  }

  if (COLLECTOR_BOX_RE.test(normalized)) return 'collector_booster_box';
  if (SET_BOX_RE.test(normalized)) return 'set_booster_box';
  if (DRAFT_BOX_RE.test(normalized)) return 'draft_booster_box';
  if (PLAY_BOX_RE.test(normalized)) return 'play_booster_box';
  if (ETB_RE.test(normalized)) return 'etb';
  if (BOOSTER_BOX_RE.test(normalized)) return 'booster_box';
  if (BUNDLE_RE.test(normalized)) return 'bundle';
  if (COMMANDER_DECK_RE.test(normalized)) return 'commander_deck';
  if (SINGLE_PACK_RE.test(normalized)) return 'single_pack';

  return 'unknown';
}

export function classifyProduct(
  title: string,
  isSealed?: boolean,
): { productType: ProductType; language: ProductLanguage } {
  return {
    productType: classifyProductType(title, isSealed),
    language: detectLanguage(title),
  };
}
