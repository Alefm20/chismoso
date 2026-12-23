import { ImportPreviewStore } from './products.service.js';

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ row: i + 2, sku: `S${i}`, name: 'x', stockOnHand: '0.0000', skuGenerated: false, errors: [], match: null }));
const entry = (tenantId: string, userId: string, n = 10) => ({ tenantId, userId, fileName: 'a.xlsx', rows: rows(n) });

describe('almacén de vistas previas de importación', () => {
  it('una sola vista previa activa por (empresa, persona): la nueva sustituye a la anterior', () => {
    const store = new ImportPreviewStore(1000);
    const first = store.put(entry('t1', 'u1'));
    const second = store.put(entry('t1', 'u1'));
    expect(store.get(first.id, 't1', 'u1')).toBeNull();
    expect(store.get(second.id, 't1', 'u1')).not.toBeNull();
    store.put(entry('t1', 'u2'));
    store.put(entry('t2', 'u1'));
    expect(store.size).toBe(3);
  });

  it('con el tope global de filas lleno rechaza con 429 IMPORT_BUSY sin expulsar las de otras empresas', () => {
    const store = new ImportPreviewStore(100);
    const other = store.put(entry('t1', 'u1', 80));
    expect(() => store.put(entry('t2', 'u2', 30))).toThrow(expect.objectContaining({ code: 'IMPORT_BUSY', status: 429 }));
    expect(store.get(other.id, 't1', 'u1')).not.toBeNull();
    // La misma persona sí puede sustituir la suya aunque esté cerca del tope.
    expect(() => store.put(entry('t1', 'u1', 90))).not.toThrow();
  });

  it('las caducadas no cuentan y solo las ve su empresa y persona', () => {
    const store = new ImportPreviewStore(100);
    const old = store.put(entry('t1', 'u1', 90), 0);
    expect(store.get(old.id, 't2', 'u1', 1)).toBeNull();
    expect(store.get(old.id, 't1', 'u1', 31 * 60 * 1000)).toBeNull();
    expect(() => store.put(entry('t2', 'u2', 50), 31 * 60 * 1000)).not.toThrow();
  });

  it('limita también el tamaño: pocas filas con mucho texto llenan la memoria igual', () => {
    const heavy = (tenantId: string, userId: string) => {
      const e = entry(tenantId, userId, 2);
      return { ...e, rows: e.rows.map((r) => ({ ...r, name: 'n'.repeat(4000) })) };
    };
    const store = new ImportPreviewStore(1000, 40_000);
    store.put(heavy('t1', 'u1'));
    store.put(heavy('t1', 'u2'));
    expect(() => store.put(heavy('t1', 'u3'))).toThrow(expect.objectContaining({ code: 'IMPORT_BUSY', status: 429 }));
    expect(() => store.put(entry('t1', 'u3', 2))).not.toThrow();
  });

  it('si la nueva no cabe, la anterior de esa persona sigue ahí', () => {
    const store = new ImportPreviewStore(100);
    store.put(entry('t1', 'u1', 60));
    const mine = store.put(entry('t2', 'u2', 30));
    expect(() => store.put(entry('t2', 'u2', 50))).toThrow(expect.objectContaining({ code: 'IMPORT_BUSY' }));
    expect(store.get(mine.id, 't2', 'u2')).not.toBeNull();
  });
});
