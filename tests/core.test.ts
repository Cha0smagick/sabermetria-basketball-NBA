import { describe, expect, it } from 'vitest';
import { elapsedAt, parseClock, parseMinutes, seasonFromGameId, seasonTypeFromGameId } from '../packages/ingest/cdn-nba.js';
import { decodeCursor, encodeCursor, METRICS_VERSION, ok } from '../apps/api/src/lib/envelope.js';

describe('ids de partido', () => {
  it('deriva la temporada del game_id', () => {
    expect(seasonFromGameId('0022400001')).toBe('2024-25');
    expect(seasonFromGameId('0029900001')).toBe('1999-00');
    expect(seasonFromGameId('0042400401')).toBe('2024-25');
  });

  it('deriva el tipo de temporada', () => {
    expect(seasonTypeFromGameId('0022400001')).toBe('regular');
    expect(seasonTypeFromGameId('0042400401')).toBe('playoffs');
    expect(seasonTypeFromGameId('0012400001')).toBe('preseason');
  });
});

describe('reloj', () => {
  it('convierte PT36M12.00S a minutos', () => {
    expect(parseMinutes('PT36M12.00S')).toBeCloseTo(36.2, 2);
    expect(parseMinutes('PT00M00.00S')).toBe(0);
    expect(parseMinutes(undefined)).toBe(0);
  });

  it('convierte el reloj a segundos restantes', () => {
    expect(parseClock('PT11M32.00S')).toBeCloseTo(692, 1);
    expect(parseClock('PT00M00.00S')).toBe(0);
  });

  it('calcula el tiempo transcurrido con prórroga', () => {
    expect(elapsedAt(1, 720)).toBe(0);
    expect(elapsedAt(1, 0)).toBe(720);
    expect(elapsedAt(4, 0)).toBe(2880);
    expect(elapsedAt(5, 300)).toBe(2880);
    expect(elapsedAt(5, 0)).toBe(3180);
  });
});

describe('envelope', () => {
  it('siempre declara versión, cobertura y hora', () => {
    const res = ok([1, 2, 3]);
    expect(res.data).toEqual([1, 2, 3]);
    expect(res.meta.metrics_version).toBe(METRICS_VERSION);
    expect(res.meta.coverage).toBe('full');
    expect(Number.isNaN(Date.parse(res.meta.computed_at))).toBe(false);
  });

  it('omite pagination cuando no hay', () => {
    expect(ok({}).pagination).toBeUndefined();
  });

  it('codifica y decodifica el cursor', () => {
    const raw = '2026-01-05T00:00:00.000Z|0022500001';
    expect(decodeCursor(encodeCursor(raw))).toBe(raw);
  });
});
