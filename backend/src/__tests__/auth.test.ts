import { describe, expect, it, vi } from 'vitest';
import { EbayAuthClient } from '../ebay/auth.js';
import { EbayApiError } from '../ebay/errors.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('EbayAuthClient', () => {
  it('throws MISSING_CREDENTIALS when id or secret is empty', async () => {
    const client = new EbayAuthClient({
      baseUrl: 'https://api.sandbox.ebay.com',
      clientId: '',
      clientSecret: '',
      timeoutMs: 5000,
    });

    await expect(client.getAccessToken()).rejects.toMatchObject({
      name: 'EbayApiError',
      code: 'MISSING_CREDENTIALS',
      httpStatus: 503,
    });
  });

  it('caches tokens and refreshes before expiry skew', async () => {
    let nowMs = 1_000_000;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'tok-1', expires_in: 120 }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'tok-2', expires_in: 120 }));

    const client = new EbayAuthClient({
      baseUrl: 'https://api.sandbox.ebay.com',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      timeoutMs: 5000,
      fetchImpl: fetchMock,
      now: () => nowMs,
    });

    const first = await client.getAccessToken();
    const second = await client.getAccessToken();
    expect(first).toBe('tok-1');
    expect(second).toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Advance into the 60s refresh skew window
    nowMs += 61_000;
    const third = await client.getAccessToken();
    expect(third).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('coalesces concurrent token requests into a single HTTP call', async () => {
    let resolveFetch!: (value: Response) => void;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const client = new EbayAuthClient({
      baseUrl: 'https://api.sandbox.ebay.com',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      timeoutMs: 5000,
      fetchImpl: fetchMock,
    });

    const p1 = client.getAccessToken();
    const p2 = client.getAccessToken();

    resolveFetch(jsonResponse({ access_token: 'shared-tok', expires_in: 7200 }));

    const [t1, t2] = await Promise.all([p1, p2]);
    expect(t1).toBe('shared-tok');
    expect(t2).toBe('shared-tok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps HTTP errors to AUTH_FAILED', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('invalid_client', { status: 401 }));

    const client = new EbayAuthClient({
      baseUrl: 'https://api.sandbox.ebay.com',
      clientId: 'bad-id',
      clientSecret: 'bad-secret',
      timeoutMs: 5000,
      fetchImpl: fetchMock,
    });

    try {
      await client.getAccessToken();
      expect.fail('Expected EbayApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(EbayApiError);
      const ebayErr = err as EbayApiError;
      expect(ebayErr.code).toBe('AUTH_FAILED');
      expect(ebayErr.httpStatus).toBe(502);
    }
  });
});
