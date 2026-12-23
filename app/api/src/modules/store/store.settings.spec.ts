import { readStoreSetup } from './store.settings.js';

const read = (env: Record<string, string>) => readStoreSetup((key) => env[key]);

describe('readStoreSetup', () => {
  it('sin dirección, no hay tienda ni error', () => {
    expect(read({})).toEqual({
      config: null,
      settings: { origin: null, currency: null, hasAccount: false, error: null },
    });
  });

  it('los ajustes que ve el resto del módulo no llevan la cuenta', () => {
    const { settings } = read({
      TIODOMIN_BASE_URL: 'https://tienda.example',
      TIODOMIN_BASE_CURRENCY: 'USD',
      TIODOMIN_USER: 'lector@example.test',
      TIODOMIN_PASSWORD: 'clave-inventada-123',
    });
    expect(settings).toEqual({ origin: 'https://tienda.example', currency: 'USD', hasAccount: true, error: null });
  });

  it('mal configurada no lanza: lo dice sin repetir el valor', () => {
    const { config, settings } = read({ TIODOMIN_BASE_URL: 'http://usuario:secreta@tienda.example' });
    expect(config).toBeNull();
    expect(settings.error).toMatch(/TIODOMIN_BASE/);
    expect(settings.error).not.toMatch(/secreta|usuario|tienda\.example/);
  });
});
