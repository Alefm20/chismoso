import { audience } from './notice-audience.js';

// El mismo filtro, evaluado en memoria.
const sees = (permissions: string[], n: { kind: string; entityType?: string }) => {
  const [byKind, failed] = audience(new Set(permissions)).OR as [{ kind: { in: string[] } }, { OR: [unknown, { entityType: { notIn: string[] } }] }];
  if (n.kind !== 'RUN_FAILED') return byKind.kind.in.includes(n.kind);
  return !n.entityType || !failed.OR[1].entityType.notIn.includes(n.entityType);
};

describe('quién ve cada aviso', () => {
  it.each([
    ['CHANNEL_BROKEN', undefined, 'canales.ver'],
    ['RECIPE_PENDING', undefined, 'estrategias.ver'],
    ['PRICE_CHANGED', undefined, 'ofertas.ver'],
    ['PROPOSAL_PENDING', undefined, 'ia.usar'],
    ['PASSWORD_RESET_REQUESTED', undefined, 'usuarios.gestionar'],
    ['RUN_FAILED', 'source_channel', 'canales.ver'],
    ['RUN_FAILED', 'store_sync_run', 'tienda.ver'],
    ['RUN_FAILED', 'exchange_rate_series', 'tasas.editar'],
    ['RUN_FAILED', 'AgentRun', 'ia.usar'],
  ])('%s %s solo con %s', (kind, entityType, permission) => {
    expect(sees([permission], { kind, entityType })).toBe(true);
    expect(sees(['avisos.ver', 'empresa.ver'], { kind, entityType })).toBe(false);
  });
});
