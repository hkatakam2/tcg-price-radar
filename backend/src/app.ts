import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { getEbayBaseUrl, type AppConfig } from './config.js';
import { EbayAuthClient } from './ebay/auth.js';
import { EbayBrowseClient } from './ebay/client.js';
import { EbayApiError } from './ebay/errors.js';
import type { ApiErrorResponse, PriceLookupResponse } from './types.js';

export interface AppDependencies {
  ebayClient?: EbayBrowseClient;
}

interface PricesQueryString {
  productId?: string;
  title?: string;
  isSealed?: string;
  limit?: string;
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

    const rawLimit = request.query.limit ? Number.parseInt(request.query.limit, 10) : config.ebayResultLimit;
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, 50)
        : config.ebayResultLimit;

    const result = await ebayClient.searchBuyItNow(title, limit);

    const payload: PriceLookupResponse = {
      productId,
      query: title,
      offers: result.offers,
      source: result.source,
      fetchedAt: result.fetchedAt,
    };

    return payload;
  });

  return app;
}
