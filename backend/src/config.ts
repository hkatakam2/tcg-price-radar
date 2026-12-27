import 'dotenv/config';

export type EbayMode = 'live' | 'mock';
export type EbayEnv = 'sandbox' | 'production';

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  corsOrigin: string;
  ebayMode: EbayMode;
  ebayEnv: EbayEnv;
  ebayClientId: string;
  ebayClientSecret: string;
  ebayMarketplaceId: string;
  ebayResultLimit: number;
  ebayTimeoutMs: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getEbayBaseUrl(ebayEnv: EbayEnv): string {
  return ebayEnv === 'production'
    ? 'https://api.ebay.com'
    : 'https://api.sandbox.ebay.com';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const ebayMode: EbayMode = env.EBAY_MODE?.toLowerCase() === 'mock' ? 'mock' : 'live';
  const ebayEnv: EbayEnv =
    env.EBAY_ENV?.toLowerCase() === 'production' ? 'production' : 'sandbox';

  return {
    port: parsePositiveInt(env.PORT, 3001),
    host: env.HOST?.trim() || '0.0.0.0',
    nodeEnv: env.NODE_ENV?.trim() || 'development',
    corsOrigin: env.CORS_ORIGIN?.trim() || '*',
    ebayMode,
    ebayEnv,
    ebayClientId: env.EBAY_CLIENT_ID?.trim() ?? '',
    ebayClientSecret: env.EBAY_CLIENT_SECRET?.trim() ?? '',
    ebayMarketplaceId: env.EBAY_MARKETPLACE_ID?.trim() || 'EBAY_US',
    ebayResultLimit: Math.min(parsePositiveInt(env.EBAY_RESULT_LIMIT, 10), 50),
    ebayTimeoutMs: parsePositiveInt(env.EBAY_TIMEOUT_MS, 8000),
  };
}
