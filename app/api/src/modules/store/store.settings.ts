import {
  readTioDominConfig,
  type TioDominConfig,
} from './tiodomin.config.js';

export const STORE_SETTINGS = Symbol('STORE_SETTINGS');
export const STORE_GATEWAY = Symbol('STORE_GATEWAY');

/** Lo que necesita saber el resto del módulo: nunca lleva la cuenta. */
export interface StoreSettings {
  /** Origen de la tienda; null si no está configurada o lo está mal. */
  origin: string | null;
  currency: string | null;
  hasAccount: boolean;
  /** Qué está mal en la configuración, sin repetir ningún valor. */
  error: string | null;
}

export interface StoreSetup {
  settings: StoreSettings;
  config: TioDominConfig | null;
}

/** Una configuración mal escrita deja la tienda sin conexión, no tumba la API. */
export function readStoreSetup(
  get: (key: string) => string | undefined,
): StoreSetup {
  let config: TioDominConfig | null = null;
  let error: string | null = null;
  try {
    config = readTioDominConfig(get);
  } catch (cause) {
    error = (cause as Error).message;
  }
  return {
    config,
    settings: {
      origin: config?.baseUrl ?? null,
      currency: config?.currency ?? null,
      hasAccount: Boolean(config?.account),
      error,
    },
  };
}
