import { FALLBACK_MODEL_ID, MODEL_CATALOG, MODEL_IDS, isModelId, resolveModel } from './model-catalog.js';

describe('model catalog', () => {
  it('ofrece Haiku, Sonnet y Opus 5.5 y nada más', () => {
    expect(MODEL_IDS).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
    expect(MODEL_CATALOG.map((m) => m.tier)).toEqual(['fast', 'balanced', 'deep']);
  });

  it('isModelId solo acepta IDs del catálogo', () => {
    expect(isModelId('claude-opus-5-5')).toBe(true);
    expect(isModelId('opus')).toBe(false);
    expect(isModelId('claude-fable-5-2')).toBe(false);
    expect(isModelId(undefined)).toBe(false);
  });

  it('resolveModel: elegido > configurado > Sonnet', () => {
    expect(resolveModel('claude-haiku-5-5', 'claude-opus-5-5')).toBe('claude-haiku-5-5');
    expect(resolveModel(null, 'claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(resolveModel(null, 'basura')).toBe(FALLBACK_MODEL_ID);
    expect(resolveModel('basura', undefined)).toBe('claude-sonnet-5-5');
  });
});
