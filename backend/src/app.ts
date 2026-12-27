import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { getEbayBaseUrl, type AppConfig } from './config.js';
import { EbayAuthClient } from './ebay/auth.js';
import { EbayBrowseClient } from './ebay/client.js';
import { EbayApiError } from './ebay/errors.js';
import { classifyProduct } from './guardrails/classifier.js';
import { applyGuardrails } from './guardrails/filterPipeline.js';
import { buildEbayQuery } from './guardrails/queryBuilder.js';
import {
  InMemoryProductMappingRepository,
  PostgresProductMappingRepository,
  type ProductMappingRepository,
} from './mappings/repository.js';
import {
  validateMappingFieldKey,
  validateMappingPatch,
} from './mappings/validation.js';
import { createEbaySourceAdapter } from './sources/ebayAdapter.js';
import {
  createGoogleShoppingAdapter,
  SerpApiShoppingClient,
} from './sources/googleShoppingAdapter.js';
import { createManaPoolAdapter } from './sources/manapoolAdapter.js';
import { runMultiSourceStream } from './sources/orchestrator.js';
import type { PriceSourceAdapter } from './sources/types.js';
import type { ApiErrorResponse, PriceLookupResponse } from './types.js';

export interface AppDependencies {
  ebayClient?: EbayBrowseClient;
  adapters?: PriceSourceAdapter[];
  mappingRepo?: ProductMappingRepository;
}

interface PricesQueryString {
  productId?: string;
  title?: string;
  categoryId?: string;
  isSealed?: string;
  includeGoogleShopping?: string;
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

function resolveCorsHeaderValue(corsOrigin: string, requestOrigin: string | undefined): string {
  if (corsOrigin === '*') return '*';
  if (corsOrigin.includes(',')) {
    const allowed = corsOrigin
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (requestOrigin && allowed.includes(requestOrigin)) {
      return requestOrigin;
    }
    return allowed[0] ?? '*';
  }
  return corsOrigin;
}

function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return undefined;
}

function parseOptionalPositiveInt(raw: string | undefined): number | null {
  if (!raw?.trim()) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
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

function parseValidatedLookupParams(query: PricesQueryString, defaultLimit: number) {
  const rawProductId = query.productId?.trim();
  const productId = rawProductId ? Number.parseInt(rawProductId, 10) : Number.NaN;
  if (!Number.isFinite(productId) || productId <= 0) {
    return {
      ok: false as const,
      error: {
        code: 'INVALID_QUERY',
        message: 'Query parameter "productId" must be a positive integer.',
      },
    };
  }

  const title = query.title?.trim() ?? '';
  if (!title) {
    return {
      ok: false as const,
      error: {
        code: 'INVALID_QUERY',
        message: 'Query parameter "title" is required and must be non-empty.',
      },
    };
  }

  const categoryId = parseOptionalPositiveInt(query.categoryId);
  const isSealed = parseOptionalBoolean(query.isSealed);
  const includeGoogleShopping = parseOptionalBoolean(query.includeGoogleShopping) ?? true;
  const tcgMarketPrice = parseOptionalPositiveNumber(query.tcgMarketPrice);
  const outlierThresholdPct = parseOptionalThreshold(query.outlierThresholdPct);

  const rawLimit = query.limit ? Number.parseInt(query.limit, 10) : defaultLimit;
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : defaultLimit;

  return {
    ok: true as const,
    params: {
      productId,
      title,
      categoryId,
      isSealed,
      includeGoogleShopping,
      limit,
      tcgMarketPrice,
      outlierThresholdPct,
    },
  };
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
    methods: ['GET', 'PUT', 'DELETE', 'OPTIONS'],
  });

  const mappingRepo: ProductMappingRepository =
    deps.mappingRepo ??
    (config.databaseUrl
      ? new PostgresProductMappingRepository(config.databaseUrl)
      : new InMemoryProductMappingRepository());
  await mappingRepo.init();
  app.addHook('onClose', async () => {
    await mappingRepo.close();
  });

  const baseUrl = getEbayBaseUrl(config.ebayEnv);
  const ebayClient =
    deps.ebayClient ??
    new EbayBrowseClient({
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

  const adapters: PriceSourceAdapter[] =
    deps.adapters ?? [
      createEbaySourceAdapter({
        client: ebayClient,
        timeoutMs: config.ebayTimeoutMs,
      }),
      createManaPoolAdapter({
        baseUrl: config.manapoolBaseUrl,
        timeoutMs: config.manapoolTimeoutMs,
        email: config.manapoolEmail,
        accessToken: config.manapoolAccessToken,
      }),
      createGoogleShoppingAdapter({
        apiKey: config.serpapiApiKey,
        timeoutMs: config.googleShoppingTimeoutMs,
        resultLimit: config.googleShoppingResultLimit,
        client: new SerpApiShoppingClient({
          apiKey: config.serpapiApiKey,
          baseUrl: config.serpapiBaseUrl,
          timeoutMs: config.googleShoppingTimeoutMs,
        }),
      }),
    ];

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
      ebayEnv: config.ebayEnv,
      credentialsConfigured: Boolean(config.ebayClientId && config.ebayClientSecret),
      database: {
        mode: mappingRepo.mode,
        configured: Boolean(config.databaseUrl),
      },
      sources: {
        ebay_bin: {
          configured: Boolean(config.ebayClientId && config.ebayClientSecret),
          env: config.ebayEnv,
        },
        manapool: {
          configured: true,
          authenticated: Boolean(config.manapoolEmail && config.manapoolAccessToken),
        },
        google_shopping: {
          provider: config.googleShoppingProvider,
          configured: Boolean(config.serpapiApiKey),
        },
      },
      timestamp: new Date().toISOString(),
    };
  });

  app.get<{ Params: { tcgplayerId: string } }>(
    '/api/products/:tcgplayerId/mapping',
    async (request, reply) => {
      const tcgplayerId = Number.parseInt(request.params.tcgplayerId, 10);
      if (!Number.isFinite(tcgplayerId) || tcgplayerId <= 0) {
        const body: ApiErrorResponse = {
          error: {
            code: 'INVALID_ID',
            message: 'Path parameter "tcgplayerId" must be a positive integer.',
          },
        };
        return reply.status(400).send(body);
      }

      const mapping = await mappingRepo.getByTcgplayerId(tcgplayerId);
      if (!mapping) {
        const body: ApiErrorResponse = {
          error: {
            code: 'NOT_FOUND',
            message: `No canonical mapping found for product #${tcgplayerId}.`,
          },
        };
        return reply.status(404).send(body);
      }
      return { mapping };
    },
  );

  app.put<{ Params: { tcgplayerId: string }; Body: unknown }>(
    '/api/products/:tcgplayerId/mapping',
    async (request, reply) => {
      const tcgplayerId = Number.parseInt(request.params.tcgplayerId, 10);
      if (!Number.isFinite(tcgplayerId) || tcgplayerId <= 0) {
        const body: ApiErrorResponse = {
          error: {
            code: 'INVALID_ID',
            message: 'Path parameter "tcgplayerId" must be a positive integer.',
          },
        };
        return reply.status(400).send(body);
      }

      const validation = validateMappingPatch(request.body);
      if (!validation.ok) {
        const body: ApiErrorResponse = {
          error: {
            code: 'VALIDATION_ERROR',
            message: validation.message,
            fieldErrors: validation.fieldErrors,
          },
        };
        return reply.status(400).send(body);
      }

      const mapping = await mappingRepo.applyUserOverride(tcgplayerId, validation.patch);
      return { mapping };
    },
  );

  app.delete<{ Params: { tcgplayerId: string; field: string } }>(
    '/api/products/:tcgplayerId/mapping/:field',
    async (request, reply) => {
      const tcgplayerId = Number.parseInt(request.params.tcgplayerId, 10);
      if (!Number.isFinite(tcgplayerId) || tcgplayerId <= 0) {
        const body: ApiErrorResponse = {
          error: {
            code: 'INVALID_ID',
            message: 'Path parameter "tcgplayerId" must be a positive integer.',
          },
        };
        return reply.status(400).send(body);
      }

      const field = validateMappingFieldKey(request.params.field);
      if (!field) {
        const body: ApiErrorResponse = {
          error: {
            code: 'INVALID_FIELD',
            message: `Unknown mapping field "${request.params.field}".`,
          },
        };
        return reply.status(400).send(body);
      }

      const mapping = await mappingRepo.resetField(tcgplayerId, field);
      if (!mapping) {
        const body: ApiErrorResponse = {
          error: {
            code: 'NOT_FOUND',
            message: `No canonical mapping found for product #${tcgplayerId}.`,
          },
        };
        return reply.status(404).send(body);
      }

      return { mapping };
    },
  );

  app.get<{ Querystring: PricesQueryString }>('/api/prices', async (request, reply) => {
    const validated = parseValidatedLookupParams(request.query, config.ebayResultLimit);
    if (!validated.ok) {
      const body: ApiErrorResponse = { error: validated.error };
      return reply.status(400).send(body);
    }

    const { productId, title, categoryId, isSealed, limit, tcgMarketPrice, outlierThresholdPct } =
      validated.params;

    const classified = classifyProduct(title, isSealed);
    let mapping = await mappingRepo.ensureBaseline({
      tcgplayerId: productId,
      title,
      categoryId,
      isSealed: isSealed ?? null,
      productType: classified.productType,
      language: classified.language,
    });

    const productType = mapping.verifiedFields.includes('product_type')
      ? mapping.productType
      : classified.productType;
    const language = mapping.verifiedFields.includes('language')
      ? mapping.language
      : classified.language;

    const { effectiveQuery, negativeKeywords } = buildEbayQuery(title, {
      productType,
      language,
    });

    // Over-fetch so post-fetch exclusions don't starve accepted results.
    const fetchLimit = Math.min(Math.max(limit * 3, 30), 50);
    const upc = mapping.upc?.trim() || undefined;
    let result = upc
      ? await ebayClient.searchBuyItNow(effectiveQuery, fetchLimit, undefined, { gtin: upc })
      : await ebayClient.searchBuyItNow(effectiveQuery, fetchLimit);
    if (upc && result.offers.length === 0) {
      result = await ebayClient.searchBuyItNow(effectiveQuery, fetchLimit);
    }

    if (result.discoveredGtin) {
      const enriched = await mappingRepo.applyAutoEnrichment(productId, {
        upc: result.discoveredGtin,
      });
      if (enriched) mapping = enriched;
    }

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
      mapping,
      filteredCount: excluded.length,
      offers: [...accepted, ...excluded],
      source: result.source,
      fetchedAt: result.fetchedAt,
    };

    return payload;
  });

  app.get<{ Querystring: PricesQueryString }>('/api/prices/stream', async (request, reply) => {
    const validated = parseValidatedLookupParams(request.query, config.ebayResultLimit);
    if (!validated.ok) {
      const body: ApiErrorResponse = { error: validated.error };
      return reply.status(400).send(body);
    }

    const {
      productId,
      title,
      categoryId,
      isSealed,
      includeGoogleShopping,
      limit,
      tcgMarketPrice,
      outlierThresholdPct,
    } = validated.params;

    const classified = classifyProduct(title, isSealed);
    const mapping = await mappingRepo.ensureBaseline({
      tcgplayerId: productId,
      title,
      categoryId,
      isSealed: isSealed ?? null,
      productType: classified.productType,
      language: classified.language,
    });

    const productType = mapping.verifiedFields.includes('product_type')
      ? mapping.productType
      : classified.productType;
    const language = mapping.verifiedFields.includes('language')
      ? mapping.language
      : classified.language;

    const { effectiveQuery, negativeKeywords } = buildEbayQuery(title, {
      productType,
      language,
    });

    const abortController = new AbortController();
    const requestOrigin =
      typeof request.headers.origin === 'string' ? request.headers.origin : undefined;

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': resolveCorsHeaderValue(config.corsOrigin, requestOrigin),
    });

    if (typeof raw.flushHeaders === 'function') {
      raw.flushHeaders();
    }

    let closed = false;
    const onClose = () => {
      if (!closed) {
        closed = true;
        abortController.abort();
      }
    };
    request.raw.once('close', onClose);
    raw.once('close', onClose);

    try {
      await runMultiSourceStream(
        adapters,
        {
          productId,
          title,
          categoryId,
          isSealed,
          includeGoogleShopping,
          limit,
          productType,
          language,
          effectiveQuery,
          negativeKeywords,
          tcgMarketPrice,
          outlierThresholdPct,
          mapping,
        },
        (event) => {
          if (closed || raw.writableEnded || raw.destroyed) return;
          raw.write(`event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`);
        },
        abortController.signal,
        {
          onEnrichment: (patch) => mappingRepo.applyAutoEnrichment(productId, patch),
          onSelfHeal: (badUpc, reason) => mappingRepo.quarantineBadUpc(productId, badUpc, reason),
          onUpcZeroHit: () => mappingRepo.recordUpcZeroHit(productId),
          onUpcHit: () => mappingRepo.resetUpcZeroHits(productId),
        },
      );
    } finally {
      closed = true;
      request.raw.off('close', onClose);
      raw.off('close', onClose);
      if (!raw.writableEnded && !raw.destroyed) {
        raw.end();
      }
    }
  });

  return app;
}
