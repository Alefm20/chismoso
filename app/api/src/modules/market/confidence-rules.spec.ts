import { ConfidenceRulesSchema, evaluateConfidence, marketSettingsFrom, median } from './confidence-rules.js';

const rules = ConfidenceRulesSchema.parse({});
const peers = ['10', '12', '11', '12'];

describe('ConfidenceRules', () => {
  it('valores por defecto: ±40 %, mínimo 3 precios, sin precio DUDOSO, canal COMPETIDOR oficial, RUMOR por defecto', () => {
    expect(rules).toMatchObject({ outlierPct: 40, minPeers: 3, noPriceDubious: true, officialChannelTypes: ['COMPETIDOR'], defaultConfidence: 'RUMOR' });
  });

  it('mediana exacta en Decimal', () => {
    expect(median(peers)).toBe('11.5000');
    expect(median(['3', '1', '2'])).toBe('2.0000');
    expect(median([])).toBeNull();
  });

  it('sin precio -> DUDOSO', () => {
    expect(evaluateConfidence({ amountUsd: null, hasPrice: false, peersUsd: peers }, rules)).toMatchObject({ confidence: 'DUDOSO', rule: 'sin_precio' });
  });

  it('fuera de ±40 % de la mediana -> DUDOSO; dentro -> por defecto', () => {
    expect(evaluateConfidence({ amountUsd: '30', hasPrice: true, peersUsd: peers }, rules)).toMatchObject({ confidence: 'DUDOSO', rule: 'fuera_de_mediana', median: '11.5000' });
    expect(evaluateConfidence({ amountUsd: '6', hasPrice: true, peersUsd: peers }, rules).confidence).toBe('DUDOSO');
    expect(evaluateConfidence({ amountUsd: '16', hasPrice: true, peersUsd: peers }, rules)).toMatchObject({ confidence: 'RUMOR', rule: 'por_defecto' });
  });

  it('con menos precios que minPeers no se aplica la mediana', () => {
    expect(evaluateConfidence({ amountUsd: '300', hasPrice: true, peersUsd: ['10', '11'] }, rules).confidence).toBe('RUMOR');
  });

  it('fuente oficial (tipo de canal o dominio) -> CONFIRMADO', () => {
    expect(evaluateConfidence({ amountUsd: '11', hasPrice: true, channelType: 'COMPETIDOR', peersUsd: [] }, rules)).toMatchObject({ confidence: 'CONFIRMADO', rule: 'fuente_oficial' });
    const withDomain = ConfidenceRulesSchema.parse({ officialDomains: ['tienda-demo.example'] });
    expect(evaluateConfidence({ amountUsd: '11', hasPrice: true, url: 'https://www.tienda-demo.example/p/1', peersUsd: [] }, withDomain).confidence).toBe('CONFIRMADO');
    expect(evaluateConfidence({ amountUsd: '11', hasPrice: true, url: 'https://otra.example/p/1', peersUsd: [] }, withDomain).confidence).toBe('RUMOR');
  });

  it('la regla se cambia por tenant: ±80 % deja de marcar 18 como dudoso; outlierPct null la desactiva', () => {
    const tenant = marketSettingsFrom({ market: { confidence: { outlierPct: 80 } } });
    expect(evaluateConfidence({ amountUsd: '18', hasPrice: true, peersUsd: peers }, rules).confidence).toBe('DUDOSO');
    expect(evaluateConfidence({ amountUsd: '18', hasPrice: true, peersUsd: peers }, tenant.confidence).confidence).toBe('RUMOR');
    const off = marketSettingsFrom({ market: { confidence: { outlierPct: null } } });
    expect(evaluateConfidence({ amountUsd: '300', hasPrice: true, peersUsd: peers }, off.confidence).confidence).toBe('RUMOR');
  });

  it('ajustes inválidos o ausentes caen a los valores por defecto (autoconfirmación 0.95)', () => {
    expect(marketSettingsFrom(null)).toEqual({ confidence: rules, matching: { autoConfirmMin: 0.95 } });
    expect(marketSettingsFrom({ market: { confidence: { outlierPct: 'mucho' } } }).confidence.outlierPct).toBe(40);
  });
});
