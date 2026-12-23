export interface TioDominConfig {
  /** Origen de la tienda: https, o http solo en este equipo. */
  baseUrl: string;
  /** Moneda base de la tienda: sus respuestas no la dicen. */
  currency: string;
  /** Cuenta de solo lectura; sin ella no hay existencias ni vendidos. */
  account: { user: string; password: string } | null;
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Origen validado. El error no repite el valor: podría llevar credenciales. */
export function storeOrigin(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  const secure =
    url?.protocol === 'https:' ||
    (url?.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname));
  // Con usuario, ruta o parámetros, href ya no es solo el origen.
  if (!url || !secure || url.href !== `${url.origin}/`)
    throw new Error(
      'TIODOMIN_BASE_URL debe ser solo el origen de la tienda, con https (http solo en local)',
    );
  return url.origin;
}

/** Lee la configuración del entorno; null si la tienda no está configurada. */
export function readTioDominConfig(
  get: (key: string) => string | undefined,
): TioDominConfig | null {
  const baseUrl = get('TIODOMIN_BASE_URL')?.trim();
  if (!baseUrl) return null;
  const currency = get('TIODOMIN_BASE_CURRENCY')?.trim() ?? '';
  if (!/^[A-Z]{3}$/.test(currency))
    throw new Error(
      'TIODOMIN_BASE_CURRENCY debe ser el código de tres letras de la moneda base de la tienda',
    );
  const user = get('TIODOMIN_USER')?.trim();
  const password = get('TIODOMIN_PASSWORD');
  if (!user !== !password)
    throw new Error('TIODOMIN_USER y TIODOMIN_PASSWORD van juntas');
  return {
    baseUrl: storeOrigin(baseUrl),
    currency,
    account: user && password ? { user, password } : null,
  };
}
