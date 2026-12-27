import { describe, expect, it } from 'vitest';
import { extractSseEvents, readSseStream } from '../sse';

describe('SSE parser', () => {
  it('extracts complete frames and keeps partial remainder', () => {
    const first = extractSseEvents(
      'event: source_started\ndata: {"source":"ebay_bin"}\n\nevent: source_results\ndata: {"so',
    );
    expect(first.events).toEqual([
      { event: 'source_started', data: '{"source":"ebay_bin"}' },
    ]);
    expect(first.remainder).toBe('event: source_results\ndata: {"so');

    const second = extractSseEvents(`${first.remainder}urce":"ebay_bin"}\n\n`);
    expect(second.events).toEqual([
      { event: 'source_results', data: '{"source":"ebay_bin"}' },
    ]);
    expect(second.remainder).toBe('');
  });

  it('reads chunked UTF-8 ReadableStream events incrementally', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      'event: source_started\n',
      'data: {"source":"manapool"}\n\n',
      'event: complete\ndata: {"totalOffers":3}\n\n',
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    });

    const received: Array<{ event: string; data: string }> = [];
    await readSseStream(stream, (evt) => received.push(evt));

    expect(received).toEqual([
      { event: 'source_started', data: '{"source":"manapool"}' },
      { event: 'complete', data: '{"totalOffers":3}' },
    ]);
  });
});
