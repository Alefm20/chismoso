import { describe, expect, it } from 'vitest';
import { sourceHealth } from './health.js';

const NOW = new Date('2026-11-23T12:00:00Z');
const base = { name: 'RemoteOK', executor: 'WORKER' as const, lastCheckedAt: null, lastError: null };

describe('sourceHealth', () => {
  it('fuente del agente', () => {
    expect(sourceHealth({ ...base, name: 'Web (agente)', executor: 'AGENT' }, {}, NOW)).toBe('AGENT');
  });

  it('sin conector registrado', () => {
    expect(sourceHealth({ ...base, name: 'Portal inventado' }, {}, NOW)).toBe('NO_CONNECTOR');
  });

  it('con conector y sin fallo reciente: lista', () => {
    expect(sourceHealth(base, {}, NOW)).toBe('READY');
  });

  it('falta una variable de entorno que el conector necesita', () => {
    expect(
      sourceHealth(base, {}, NOW, { requiredEnv: ['ALGO_KEY'] }),
    ).toBe('MISSING_KEY');
    expect(sourceHealth(base, { ALGO_KEY: 'x' }, NOW, { requiredEnv: ['ALGO_KEY'] })).toBe('READY');
  });

  it('último intento fallido en las últimas 24 h: no disponible', () => {
    const failed = { ...base, lastCheckedAt: new Date('2026-11-23T10:00:00Z'), lastError: 'Overpass 502' };
    expect(sourceHealth(failed, {}, NOW)).toBe('UNAVAILABLE');
    const old = { ...failed, lastCheckedAt: new Date('2026-11-21T10:00:00Z') };
    expect(sourceHealth(old, {}, NOW)).toBe('READY');
  });
});
