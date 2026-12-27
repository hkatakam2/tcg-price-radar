import { describe, expect, it } from 'vitest';
import { computeDelta, normalizeBackendUrl } from '../pricing';

describe('computeDelta', () => {
  it('returns negative delta and isCheaper=true when external landed price is lower', () => {
    const delta = computeDelta(112.99, 130.0);
    expect(delta).toEqual({
      dollarDelta: -17.01,
      percentDelta: -13.1,
      isCheaper: true,
    });
  });

  it('returns positive delta and isCheaper=false when external landed price is higher', () => {
    const delta = computeDelta(140.5, 130.0);
    expect(delta).toEqual({
      dollarDelta: 10.5,
      percentDelta: 8.1,
      isCheaper: false,
    });
  });

  it('returns null when TCGplayer Market price is missing or zero', () => {
    expect(computeDelta(100, null)).toBeNull();
    expect(computeDelta(100, 0)).toBeNull();
    expect(computeDelta(100, -5)).toBeNull();
  });
});

describe('normalizeBackendUrl', () => {
  it('strips trailing slashes and preserves path prefix', () => {
    expect(normalizeBackendUrl('http://localhost:3001/')).toBe('http://localhost:3001');
    expect(normalizeBackendUrl('https://api.example.com/radar///')).toBe('https://api.example.com/radar');
  });

  it('rejects non-http(s) URLs and malformed input', () => {
    expect(normalizeBackendUrl('')).toBeNull();
    expect(normalizeBackendUrl('ftp://localhost:3001')).toBeNull();
    expect(normalizeBackendUrl('not a url')).toBeNull();
  });
});
