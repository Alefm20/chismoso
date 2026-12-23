import { chunkOffers, MarketPreviewStore } from './market-import.service.js';

type Entry = Parameters<MarketPreviewStore['put']>[0];
const entry = (tenantId: string, userId: string, prices = 1): Entry =>
  ({ tenantId, userId, fileName: 'x.xlsx', format: 'PRECIOS', offers: [{ prices: Array(prices).fill({}) }], result: {} }) as unknown as Entry;

describe('vistas previas en memoria', () => {
  it('son de quien las creó, caducan y la nueva sustituye a la anterior', () => {
    const store = new MarketPreviewStore();
    const p = store.put(entry('t1', 'u1'), 0);
    expect(store.get(p.id, 't1', 'u1', 1)?.id).toBe(p.id);
    expect(store.get(p.id, 't1', 'u2', 1)).toBeNull();
    expect(store.get(p.id, 't2', 'u1', 1)).toBeNull();
    expect(store.get(p.id, 't1', 'u1', 30 * 60_000)).toBeNull();
    const next = store.put(entry('t1', 'u1'), 1);
    expect(store.get(p.id, 't1', 'u1', 2)).toBeNull();
    expect(store.get(next.id, 't1', 'u1', 2)).not.toBeNull();
  });

  it('con el tope lleno se rechaza la nueva sin perder ninguna; las caducadas dejan sitio', () => {
    const store = new MarketPreviewStore(10);
    const other = store.put(entry('t1', 'u1', 5), 0);
    const mine = store.put(entry('t2', 'u2', 2), 0);
    expect(() => store.put(entry('t2', 'u2', 5), 1)).toThrow(expect.objectContaining({ code: 'IMPORT_BUSY' }));
    expect(store.get(other.id, 't1', 'u1', 1)).not.toBeNull();
    expect(store.get(mine.id, 't2', 'u2', 1)).not.toBeNull();
    expect(store.put(entry('t2', 'u2', 9), 30 * 60_000)).toBeDefined();
  });
});

describe('trozos', () => {
  const offer = (title: string, prices: number) => ({ title, prices: Array(prices).fill(0) });
  it('ofertas enteras, sin pasar del tope salvo una que lo supere sola, y ninguna perdida', () => {
    const offers = [offer('b', 2), offer('A', 3), offer('a', 1), offer('c', 9), offer('B', 0)];
    const chunks = chunkOffers(offers, 5);
    expect(chunks.map((c) => c.map((o) => o.title))).toEqual([['A', 'a'], ['b', 'B'], ['c']]);
    expect(chunkOffers([], 5)).toEqual([]);
  });
});
