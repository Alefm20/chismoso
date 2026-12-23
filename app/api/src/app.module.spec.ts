import { describe, expect, it } from 'vitest';
import { AppModule } from './app.module.js';

describe('AppModule', () => {
  it('registra los módulos de dominio, aunque aún estén vacíos', () => {
    const names = (Reflect.getMetadata('imports', AppModule) as { name?: string }[]).map((m) => m.name);
    for (const m of ['CatalogModule', 'FxModule', 'MarketModule', 'CollectionModule', 'StoreModule', 'StudyModule']) expect(names).toContain(m);
  });
});
