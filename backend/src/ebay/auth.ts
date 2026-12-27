import { EbayApiError } from './errors.js';

export interface EbayAuthOptions {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

interface EbayTokenResponse {
  access_token?: string;
  expires_in?: number;
  token_type?: string;
}

const TOKEN_SCOPE = 'https://api.ebay.com/oauth/api_scope';
const REFRESH_SKEW_MS = 60_000;

export class EbayAuthClient {
  private readonly baseUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  private cachedToken: CachedToken | null = null;
  private inflight: Promise<string> | null = null;

  constructor(options: EbayAuthOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  invalidate(): void {
    this.cachedToken = null;
  }

  async getAccessToken(): Promise<string> {
    if (!this.clientId || !this.clientSecret) {
      throw new EbayApiError(
        'MISSING_CREDENTIALS',
        'eBay API credentials are missing. Set EBAY_CLIENT_ID and EBAY_CLIENT_SECRET in backend/.env or switch EBAY_MODE=mock.',
        503,
      );
    }

    if (this.cachedToken && this.now() < this.cachedToken.expiresAtMs - REFRESH_SKEW_MS) {
      return this.cachedToken.accessToken;
    }

    if (this.inflight) {
      return this.inflight;
    }

    this.inflight = this.fetchToken().finally(() => {
      this.inflight = null;
    });

    return this.inflight;
  }

  private async fetchToken(): Promise<string> {
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      scope: TOKEN_SCOPE,
    }).toString();

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/identity/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (isTimeoutError(error)) {
        throw new EbayApiError('TIMEOUT', 'Timed out waiting for eBay OAuth token.', 504, true);
      }
      throw new EbayApiError('AUTH_FAILED', 'Network error contacting eBay OAuth endpoint.', 502, true);
    }

    if (!response.ok) {
      if (response.status === 429) {
        throw new EbayApiError('RATE_LIMITED', 'eBay OAuth rate limit exceeded.', 429, true);
      }
      const detail = await safeReadText(response);
      throw new EbayApiError(
        'AUTH_FAILED',
        `eBay OAuth token request failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`,
        502,
      );
    }

    const data = (await response.json()) as EbayTokenResponse;
    if (!data.access_token || typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in)) {
      throw new EbayApiError('AUTH_FAILED', 'eBay OAuth response was missing access_token or expires_in.', 502);
    }

    this.cachedToken = {
      accessToken: data.access_token,
      expiresAtMs: this.now() + data.expires_in * 1000,
    };

    return data.access_token;
  }
}

export function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

async function safeReadText(response: Response): Promise<string> {
  try {
    return (await response.text()).trim();
  } catch {
    return '';
  }
}
