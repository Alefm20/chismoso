import { describe, expect, it } from 'vitest';
import { SOURCE_CONNECTORS, findConnectorBySourceName } from './index.js';

describe('registro de conectores de empleo', () => {
  it('no incluye Adzuna (API de pago; se retiró)', () => {
    expect(findConnectorBySourceName('Adzuna')).toBeUndefined();
  });

  it('los nombres de fuente son únicos', () => {
    const names = SOURCE_CONNECTORS.map((c) => c.sourceName);
    expect(new Set(names).size).toBe(names.length);
  });
});
