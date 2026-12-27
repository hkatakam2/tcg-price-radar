import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { getEbayBaseUrl, type AppConfig } from './config.js';
import { EbayAuthClient } from './ebay/auth.js';
import { EbayBrowseClient } from './ebay/client.js';
import { EbayApiError } from './ebay/errors.js';
import { classifyProduct } from './guardrails/classifier.js';
import { applyGuardrails } from './guardrails/filterPipeline.js';
import { buildEbayQuery } from './guardrails/queryBuilder.js';
import type { ApiErrorResponse, PriceLookupResponse } from './types.js';

export interface AppDependencies {
  ebayClient?: EbayBrowseClient;
}

interface PricesQueryString {
  productId?: string;
  title?: string;
  isSealed?: string;
  limit?: string;
  tcgMarketPrice?: string;
  outlierThresholdPct?: string;
}

function parseOrigin(corsOrigin: string): boolean | string | string[] {
  if (corsOrigin === '*') return true;
  if (corsOrigin.includes(',')) {
    return corsOrigin
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return corsOrigin;
}

function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return undefined;
}

function parseOptionalPositiveNumber(raw: string | undefined): number | null {
  if (!raw?.trim()) return null;
  const parsed = Number.parseFloat(raw.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseOptionalThreshold(raw: string | undefined): number | undefined {
  if (!raw?.trim()) return undefined;
  const parsed = Number.parseFloat(raw.trim());
  if (!Number.isFinite(parsed)) return undefined;
  return Math.min(99, Math.max(1, parsed));
}

export async function buildApp(
  config: AppConfig,
  deps: AppDependencies = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.nodeEnv !== 'test',
  });

  await app.register(cors, {
    origin: parseOrigin(config.corsOrigin),
    methods: ['GET', 'OPTIONS'],
  });

  const baseUrl = getEbayBaseUrl(config.ebayEnv);
  const ebayClient =
    deps.ebayClient ??
    new EbayBrowseClient({
      mode: config.ebayMode,
      env: config.ebayEnv,
      baseUrl,
      marketplaceId: config.ebayMarketplaceId,
      timeoutMs: config.ebayTimeoutMs,
      authClient: new EbayAuthClient({
        baseUrl,
        clientId: config.ebayClientId,
        clientSecret: config.ebayClientSecret,
        timeoutMs: config.ebayTimeoutMs,
      }),
    });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof EbayApiError) {
      const body: ApiErrorResponse = {
        error: {
          code: error.code,
          message: error.message,
        },
      };
      return reply.status(error.httpStatus).send(body);
    }

    app.log.error(error);
    const body: ApiErrorResponse = {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Unexpected server error while handling request.',
      },
    };
    return reply.status(500).send(body);
  });

  app.get('/health', async () => {
    return {
      status: 'ok',
      ebayMode: config.ebayMode,
      ebayEnv: config.ebayEnv,
      credentialsConfigured: Boolean(config.ebayClientId && config.ebayClientSecret),
      timestamp: new Date().toISOString(),
    };
  });

  app.get<{ Querystring: PricesQueryString }>('/api/prices', async (request, reply) => {
    const rawProductId = request.query.productId?.trim();
    const productId = rawProductId ? Number.parseInt(rawProductId, 10) : Number.NaN;
    if (!Number.isFinite(productId) || productId <= 0) {
      const body: ApiErrorResponse = {
        error: {
          code: 'INVALID_QUERY',
          message: 'Query parameter "productId" must be a positive integer.',
        },
      };
      return reply.status(400).send(body);
    }

    const title = request.query.title?.trim() ?? '';
    if (!title) {
      const body: ApiErrorResponse = {
        error: {
          code: 'INVALID_QUERY',
          message: 'Query parameter "title" is required and must be non-empty.',
        },
      };
      return reply.status(400).send(body);
    }

    const isSealed = parseOptionalBoolean(request.query.isSealed);
    const tcgMarketPrice = parseOptionalPositiveNumber(request.query.tcgMarketPrice);
    const outlierThresholdPct = parseOptionalThreshold(request.query.outlierThresholdPct);

    const rawLimit = request.query.limit
      ? Number.parseInt(request.query.limit, 10)
      : config.ebayResultLimit;
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, 50)
        : config.ebayResultLimit;

    const { productType, language } = classifyProduct(title, isSealed);
    const { effectiveQuery, negativeKeywords } = buildEbayQuery(title, {
      productType,
      language,
    });

    // Over-fetch slightly so post-fetch exclusions don't starve accepted results.
    const fetchLimit = Math.min(Math.max(limit * 2, 20), 50);
    const result = await ebayClient.searchBuyItNow(effectiveQuery, fetchLimit);

    const evaluated = applyGuardrails(result.offers, {
      sourceTitle: title,
      productType,
      language,
      isSealed,
      tcgMarketPrice,
      outlierThresholdPct,
    });

    const accepted = evaluated.filter((offer) => offer.filterStatus === 'accepted').slice(0, limit);
    const excluded = evaluated.filter((offer) => offer.filterStatus === 'excluded');

    const payload: PriceLookupResponse = {
      productId,
      query: title,
      classification: {
        productType,
        language,
        effectiveQuery,
        negativeKeywords,
      },
      filteredCount: excluded.length,
      offers: [...accepted, ...excluded],
      source: result.source,
      fetchedAt: result.fetchedAt,
    };

    return payload;
  });

  return app;
}
