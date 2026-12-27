import type { EbayEnv } from '../config.js';
import type { Offer, SourceMeta } from '../types.js';
import { EbayAuthClient, isTimeoutError } from './auth.js';
import { EbayApiError } from './errors.js';
import { normalizeEbaySearchResponse, type EbaySearchResponse } from './normalizer.js';

export interface EbayBrowseClientOptions {
  env: EbayEnv;
  baseUrl: string;
  marketplaceId: string;
  timeoutMs: number;
  authClient: EbayAuthClient;
  fetchImpl?: typeof fetch;
}

export interface EbaySearchResult {
  offers: Offer[];
  source: SourceMeta;
  fetchedAt: string;
}

export class EbayBrowseClient {
  private readonly env: EbayEnv;
  private readonly baseUrl: string;
  private readonly marketplaceId: string;
  private readonly timeoutMs: number;
  private readonly authClient: EbayAuthClient;
  private readonly fetchImpl: typeof fetch;

  constructor(options: EbayBrowseClientOptions) {
    this.env = options.env;
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.marketplaceId = options.marketplaceId;
    this.timeoutMs = options.timeoutMs;
    this.authClient = options.authClient;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async searchBuyItNow(
    query: string,
    limit: number,
    signal?: AbortSignal,
  ): Promise<EbaySearchResult> {
    const startedAt = Date.now();
    const fetchedAt = new Date().toISOString();

    const raw = await this.fetchLive(query, limit, true, signal);
    const offers = normalizeEbaySearchResponse(raw, fetchedAt, limit);
    const latencyMs = Date.now() - startedAt;

    return {
      offers,
      fetchedAt,
      source: {
        id: 'ebay_bin',
        label: 'eBay BIN',
        env: this.env,
        totalReturned: offers.length,
        latencyMs,
      },
    };
  }

  private async fetchLive(
    query: string,
    limit: number,
    allowAuthRetry: boolean,
    externalSignal?: AbortSignal,
  ): Promise<EbaySearchResponse> {
    const token = await this.authClient.getAccessToken();

    const params = new URLSearchParams({
      q: query,
      filter: 'buyingOptions:{FIXED_PRICE},conditions:{NEW}',
      sort: 'price',
      limit: String(Math.min(Math.max(1, limit), 50)),
    });

    const url = `${this.baseUrl}/buy/browse/v1/item_summary/search?${params.toString()}`;
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const combinedSignal = externalSignal
      ? AbortSignal.any([timeoutSignal, externalSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-EBAY-C-MARKETPLACE-ID': this.marketplaceId,
          Accept: 'application/json',
        },
        signal: combinedSignal,
      });
    } catch (error) {
      if (externalSignal?.aborted) {
        throw error;
      }
      if (isTimeoutError(error) || timeoutSignal.aborted) {
        throw new EbayApiError('TIMEOUT', 'Timed out waiting for eBay Browse API.', 504, true);
      }
      throw new EbayApiError(
        'UPSTREAM_ERROR',
        'Network error contacting eBay Browse API.',
        502,
        true,
      );
    }

    if (response.status === 401 && allowAuthRetry) {
      this.authClient.invalidate();
      return this.fetchLive(query, limit, false, externalSignal);
    }

    if (response.status === 429) {
      throw new EbayApiError(
        'RATE_LIMITED',
        'eBay Browse API rate limit exceeded. Please try again shortly.',
        429,
        true,
      );
    }

    if (!response.ok) {
      const detail = await safeReadText(response);
      throw new EbayApiError(
        'UPSTREAM_ERROR',
        `eBay Browse API request failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`,
        502,
        response.status >= 500,
      );
    }

    return (await response.json()) as EbaySearchResponse;
  }
}

async function safeReadText(response: Response): Promise<string> {
  try {
    return (await response.text()).trim();
  } catch {
    return '';
  }
}
