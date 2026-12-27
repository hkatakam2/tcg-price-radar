import 'dotenv/config';

export type EbayEnv = 'sandbox' | 'production';

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  corsOrigin: string;
  ebayEnv: EbayEnv;
  ebayClientId: string;
  ebayClientSecret: string;
  ebayMarketplaceId: string;
  ebayResultLimit: number;
  ebayTimeoutMs: number;
  manapoolBaseUrl: string;
  manapoolTimeoutMs: number;
  manapoolEmail: string;
  manapoolAccessToken: string;
  googleShoppingProvider: 'serpapi';
  serpapiApiKey: string;
  serpapiBaseUrl: string;
  googleShoppingTimeoutMs: number;
  googleShoppingResultLimit: number;
  databaseUrl: string;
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
  const ebayEnv: EbayEnv =
    env.EBAY_ENV?.toLowerCase() === 'production' ? 'production' : 'sandbox';

  return {
    port: parsePositiveInt(env.PORT, 3001),
    host: env.HOST?.trim() || '0.0.0.0',
    nodeEnv: env.NODE_ENV?.trim() || 'development',
    corsOrigin: env.CORS_ORIGIN?.trim() || '*',
    ebayEnv,
    ebayClientId: env.EBAY_CLIENT_ID?.trim() ?? '',
    ebayClientSecret: env.EBAY_CLIENT_SECRET?.trim() ?? '',
    ebayMarketplaceId: env.EBAY_MARKETPLACE_ID?.trim() || 'EBAY_US',
    ebayResultLimit: Math.min(parsePositiveInt(env.EBAY_RESULT_LIMIT, 10), 50),
    ebayTimeoutMs: parsePositiveInt(env.EBAY_TIMEOUT_MS, 8000),
    manapoolBaseUrl: env.MANAPOOL_BASE_URL?.trim() || 'https://manapool.com/api/v1',
    manapoolTimeoutMs: parsePositiveInt(env.MANAPOOL_TIMEOUT_MS, 5000),
    manapoolEmail: env.MANAPOOL_EMAIL?.trim() ?? '',
    manapoolAccessToken: env.MANAPOOL_ACCESS_TOKEN?.trim() ?? '',
    googleShoppingProvider: 'serpapi',
    serpapiApiKey: env.SERPAPI_API_KEY?.trim() ?? '',
    serpapiBaseUrl: env.SERPAPI_BASE_URL?.trim() || 'https://serpapi.com',
    googleShoppingTimeoutMs: parsePositiveInt(env.GOOGLE_SHOPPING_TIMEOUT_MS, 12000),
    googleShoppingResultLimit: Math.min(
      parsePositiveInt(env.GOOGLE_SHOPPING_RESULT_LIMIT, 15),
      40,
    ),
    databaseUrl: env.DATABASE_URL?.trim() ?? '',
  };
}
