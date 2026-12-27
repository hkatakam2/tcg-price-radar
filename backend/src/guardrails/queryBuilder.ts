import type { ProductLanguage, ProductType } from '../types.js';

const MAX_QUERY_LENGTH = 280;

const BOX_TYPES = new Set<ProductType>([
  'booster_box',
  'collector_booster_box',
  'set_booster_box',
  'draft_booster_box',
  'play_booster_box',
]);

const BASE_NEGATIVES = ['-empty', '-proxy', '-repack', '-damaged'];

const BOX_NEGATIVES = [
  '-"booster pack"',
  '-"single pack"',
  '-single',
  '-empty',
  '-"box only"',
  '-case',
  '-lot',
  '-proxy',
  '-repack',
  '-damaged',
  '-bundle',
  '-hanger',
  '-code',
  '-codes',
  '-ptcgo',
  '-protector',
  '-protectors',
];

const TYPE_NEGATIVES: Record<ProductType, string[]> = {
  booster_box: BOX_NEGATIVES,
  collector_booster_box: BOX_NEGATIVES,
  set_booster_box: BOX_NEGATIVES,
  draft_booster_box: BOX_NEGATIVES,
  play_booster_box: BOX_NEGATIVES,
  etb: ['-"box only"', '-empty', '-sleeves', '-dice', '-case', '-proxy', '-repack', '-damaged', '-code', '-codes', '-ptcgo', '-protector', '-protectors'],
  bundle: ['-empty', '-"box only"', '-case', '-proxy', '-repack', '-damaged', '-code', '-codes', '-ptcgo', '-protector', '-protectors'],
  commander_deck: ['-empty', '-"box only"', '-case', '-proxy', '-repack', '-damaged', '-code', '-codes', '-ptcgo', '-protector', '-protectors'],
  single_pack: ['-empty', '-proxy', '-repack', '-damaged', '-case', '-"booster box"'],
  case: ['-empty', '-"box only"', '-single', '-proxy', '-repack', '-damaged'],
  unknown: [...BASE_NEGATIVES],
};

const LANGUAGE_NEGATIVES: Partial<Record<ProductLanguage, string[]>> = {
  en: ['-japanese', '-japan', '-jp', '-korean', '-chinese'],
  ja: ['-korean', '-chinese'],
  ko: ['-japanese', '-japan', '-jp', '-chinese'],
  zh: ['-japanese', '-japan', '-jp', '-korean'],
};

function stripNegativePrefix(token: string): string {
  return token.replace(/^-/, '').replace(/^"|"$/g, '').trim().toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function titleContainsPositiveTerm(titleLower: string, term: string): boolean {
  const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i');
  return re.test(titleLower);
}

export function buildEbayQuery(
  title: string,
  classification: { productType: ProductType; language: ProductLanguage },
): { effectiveQuery: string; negativeKeywords: string[] } {
  const baseTitle = title.trim();
  if (!baseTitle) {
    return { effectiveQuery: '', negativeKeywords: [] };
  }

  const titleLower = baseTitle.toLowerCase();
  const candidates: string[] = [
    ...(TYPE_NEGATIVES[classification.productType] ?? BASE_NEGATIVES),
  ];

  // Add language exclusions when appropriate (never block the source product's own language).
  const langNegs = LANGUAGE_NEGATIVES[classification.language];
  if (langNegs) {
    candidates.push(...langNegs);
  } else if (BOX_TYPES.has(classification.productType)) {
    // Non-en/ja/ko/zh source language: do not exclude Japanese/Korean/Chinese arbitrarily.
  }

  const seen = new Set<string>();
  const negativeKeywords: string[] = [];
  let effectiveQuery = baseTitle;

  for (const token of candidates) {
    const normalizedToken = token.toLowerCase();
    if (seen.has(normalizedToken)) continue;
    seen.add(normalizedToken);

    const positiveTerm = stripNegativePrefix(token);
    if (!positiveTerm || titleContainsPositiveTerm(titleLower, positiveTerm)) {
      continue;
    }

    const nextQuery = `${effectiveQuery} ${token}`;
    if (nextQuery.length > MAX_QUERY_LENGTH) {
      break;
    }

    effectiveQuery = nextQuery;
    negativeKeywords.push(token);
  }

  return { effectiveQuery, negativeKeywords };
}
