import { setTimeout as wait } from 'node:timers/promises';
import type { z } from 'zod';
import type { StoreIssueCode } from './store.gateway.js';
import { storeOrigin, type TioDominConfig } from './tiodomin.config.js';
import {
  accountPageSchema,
  brandsSchema,
  departmentsSchema,
  detailSchema,
  hiddenDetailSchema,
  isSafeSlug,
  listPageSchema,
  loginSchema,
  slugsSchema,
} from './tiodomin.schemas.js';

// Lista cerrada (RULE-026). Quien usa el cliente no elige ruta ni método: solo
// puede llamar a las consultas de abajo, y el único POST es el del login.
const LOGIN = '/api/login';
const PRODUCTS = '/api/public/products';
const SLUGS = '/api/public/products_slugs';
const BRANDS = '/api/public/brands';
const DEPARTMENTS = '/api/departments';
const ACCOUNT_PRODUCTS = '/api/products';

const USER_AGENT = 'Chismoso/0.1 (store reader)';
const PER_PAGE = '100';
// La tienda admite 60 peticiones por minuto: nunca menos de un segundo.
const MIN_INTERVAL_MS = 1000;
const DEFAULT_INTERVAL_MS = 1100;
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 5_000_000;
// Cada login crea una sesión sin caducidad y cinco fallos bloquean la cuenta.
const LOGIN_COOLDOWN_MS = 60 * 60 * 1000;
/** Respuestas del login que rechazan la cuenta; Laravel usa la 422. */
const REJECTED_LOGIN = [401, 403, 422];
/** Fallos del login que no son de la cuenta: se dan tal cual. */
const NOT_ABOUT_LOGIN: StoreIssueCode[] = [
  'CANCELLED',
  'RATE_LIMITED',
  'NETWORK',
];

const MESSAGES: Partial<Record<StoreIssueCode, string>> = {
  CANCELLED: 'lectura cancelada',
  TIMEOUT: 'la tienda tardó demasiado',
  NETWORK: 'no se pudo conectar con la tienda',
  RATE_LIMITED: 'la tienda pide bajar el ritmo (429)',
  SERVER_ERROR: 'la tienda respondió con un error suyo',
  NOT_FOUND: 'la tienda no lo encuentra o no lo muestra',
  REDIRECTED: 'la tienda redirige a otra dirección y no se sigue',
  TOO_LARGE: 'respuesta demasiado grande',
  INVALID_RESPONSE: 'respuesta que no tiene la forma esperada',
  LOGIN_FAILED: 'no se pudo entrar con la cuenta de la tienda',
  UNAUTHORIZED: 'la tienda no acepta la sesión recién creada',
  FORBIDDEN: 'la cuenta no tiene permiso para esta consulta',
};

/** Solo lleva código y estado: nunca cuerpo, cabeceras ni causa original. */
export class StoreReadError extends Error {
  constructor(
    readonly code: StoreIssueCode,
    readonly status?: number,
  ) {
    const reason = MESSAGES[code] ?? 'la tienda rechazó la consulta';
    super(status ? `${reason} [${status}]` : reason);
    this.name = 'StoreReadError';
  }
}

export interface TioDominClientDeps {
  sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>;
  /** Reloj en milisegundos; por defecto, uno que nunca retrocede. */
  now?: () => number;
  /** Pausa entre peticiones; por debajo de un segundo se ignora. */
  minIntervalMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
}

export type TioDominClient = ReturnType<typeof createTioDominClient>;

interface Call {
  query?: Record<string, string>;
  token?: string;
  signal?: AbortSignal;
  /** Forma del 404 propio de la tienda; otro 404 es un fallo cualquiera. */
  notFound?: z.ZodType;
}

function statusError(status: number): StoreReadError {
  const code: StoreIssueCode =
    status >= 300 && status < 400
      ? 'REDIRECTED'
      : status >= 500
        ? 'SERVER_ERROR'
        : ((
            {
              401: 'UNAUTHORIZED',
              403: 'FORBIDDEN',
              404: 'NOT_FOUND',
              429: 'RATE_LIMITED',
            } as const
          )[status] ?? 'HTTP_ERROR');
  return new StoreReadError(code, status);
}

async function readCapped(response: Response, maxBytes: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new StoreReadError('TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Cliente de solo lectura. Conviene una instancia por proceso: guarda el token
 * en memoria y lleva la pausa entre peticiones, que van de una en una.
 */
export function createTioDominClient(
  config: TioDominConfig,
  deps: TioDominClientDeps = {},
) {
  const origin = storeOrigin(config.baseUrl);
  const { account } = config;
  const now = deps.now ?? (() => performance.now());
  const sleep =
    deps.sleep ??
    ((ms: number, signal?: AbortSignal) => wait(ms, undefined, { signal }));
  const interval = Math.max(
    MIN_INTERVAL_MS,
    deps.minIntervalMs ?? DEFAULT_INTERVAL_MS,
  );
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? MAX_BYTES;

  let lastStart: number | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let token: string | undefined;
  let loginBlock: { until: number; code: StoreIssueCode } | undefined;

  /**
   * Una operación detrás de otra; el fallo de una no afecta a la siguiente. Al
   * cancelar se responde ya; si aún no había empezado, no llega a pedir nada.
   */
  function inTurn<T>(
    operation: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const result = queue.then(operation);
    queue = result.catch(() => undefined);
    if (!signal) return result;
    return new Promise<T>((resolve, reject) => {
      const cancel = () => reject(new StoreReadError('CANCELLED'));
      if (signal.aborted) cancel();
      signal.addEventListener('abort', cancel, { once: true });
      void result
        .then(resolve, reject)
        .finally(() => signal.removeEventListener('abort', cancel));
    });
  }

  async function send<S extends z.ZodType>(
    path: string,
    schema: S,
    { query, token: bearer, signal, notFound }: Call,
  ): Promise<z.output<S>> {
    const timeout = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      signal?.throwIfAborted();
      const pause =
        lastStart === undefined ? 0 : interval - (now() - lastStart);
      if (pause > 0) await sleep(pause, signal);
      signal?.throwIfAborted();
      lastStart = now();
      timer = setTimeout(() => timeout.abort(), timeoutMs);

      const url = new URL(path, origin);
      url.search = new URLSearchParams(query).toString();
      const login = path === LOGIN;
      const response = await fetch(url, {
        method: login ? 'POST' : 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...(login && { 'Content-Type': 'application/json' }),
          ...(bearer && { Authorization: `Bearer ${bearer}` }),
        },
        body: login
          ? JSON.stringify({
              email: account?.user,
              password: account?.password,
            })
          : undefined,
        signal: signal
          ? AbortSignal.any([signal, timeout.signal])
          : timeout.signal,
      });
      if (response.status === 404 && notFound) {
        const text = await readCapped(response, maxBytes);
        throw notFound.safeParse(parseJson(text)).success
          ? statusError(404)
          : new StoreReadError('HTTP_ERROR', 404);
      }
      if (response.status !== 200) {
        await response.body?.cancel();
        throw statusError(response.status);
      }
      const read = schema.safeParse(
        parseJson(await readCapped(response, maxBytes)),
      );
      if (!read.success) throw new StoreReadError('INVALID_RESPONSE');
      return read.data;
    } catch (error) {
      if (signal?.aborted) throw new StoreReadError('CANCELLED');
      if (error instanceof StoreReadError) throw error;
      throw new StoreReadError(timeout.signal.aborted ? 'TIMEOUT' : 'NETWORK');
    } finally {
      clearTimeout(timer);
    }
  }

  function blockLogin(code: StoreIssueCode, status?: number): StoreReadError {
    token = undefined;
    loginBlock = { until: now() + LOGIN_COOLDOWN_MS, code };
    return new StoreReadError(code, status);
  }

  async function signIn(signal?: AbortSignal): Promise<string> {
    if (!account) throw new StoreReadError('LOGIN_FAILED');
    if (loginBlock && now() < loginBlock.until)
      throw new StoreReadError(loginBlock.code);
    try {
      token = (await send(LOGIN, loginSchema, { signal })).token;
      loginBlock = undefined;
      return token;
    } catch (error) {
      const { code, status } = error as StoreReadError;
      if (NOT_ABOUT_LOGIN.includes(code)) throw error;
      throw REJECTED_LOGIN.includes(status ?? 0)
        ? blockLogin('LOGIN_FAILED', status)
        : new StoreReadError('LOGIN_FAILED', status);
    }
  }

  /** Con cuenta: reutiliza el token y entra otra vez, una sola, tras un 401. */
  async function sendWithAccount<S extends z.ZodType>(
    path: string,
    schema: S,
    call: Call,
  ): Promise<z.output<S>> {
    const expired = (error: unknown) =>
      error instanceof StoreReadError && error.code === 'UNAUTHORIZED';
    const current = token ?? (await signIn(call.signal));
    try {
      return await send(path, schema, { ...call, token: current });
    } catch (error) {
      if (!expired(error)) throw error;
    }
    token = undefined;
    const renewed = await signIn(call.signal);
    try {
      return await send(path, schema, { ...call, token: renewed });
    } catch (error) {
      if (expired(error)) throw blockLogin('UNAUTHORIZED', 401);
      throw error;
    }
  }

  /** Una página distinta de la pedida haría repetir o saltar productos. */
  function samePage<P extends { page: number }>(read: P, page: number): P {
    if (read.page !== page) throw new StoreReadError('INVALID_RESPONSE');
    return read;
  }

  const pageQuery = (page: number) => ({
    page: String(page),
    perPage: PER_PAGE,
  });

  return {
    hasAccount: account !== null,

    listProducts: (page: number, signal?: AbortSignal) =>
      inTurn(
        async () =>
          samePage(
            await send(PRODUCTS, listPageSchema, {
              query: pageQuery(page),
              signal,
            }),
            page,
          ),
        signal,
      ),

    showProduct: (slug: string, signal?: AbortSignal) =>
      inTurn(async () => {
        if (!isSafeSlug(slug)) throw new StoreReadError('INVALID_RESPONSE');
        const path = `${PRODUCTS}/${encodeURIComponent(slug)}`;
        return send(path, detailSchema, {
          signal,
          notFound: hiddenDetailSchema,
        });
      }, signal),

    listSlugs: (signal?: AbortSignal) =>
      inTurn(() => send(SLUGS, slugsSchema, { signal }), signal),

    listBrands: (signal?: AbortSignal) =>
      inTurn(() => send(BRANDS, brandsSchema, { signal }), signal),

    listDepartments: (signal?: AbortSignal) =>
      inTurn(() => send(DEPARTMENTS, departmentsSchema, { signal }), signal),

    listAccountProducts: (page: number, signal?: AbortSignal) =>
      inTurn(
        async () =>
          samePage(
            await sendWithAccount(ACCOUNT_PRODUCTS, accountPageSchema, {
              query: pageQuery(page),
              signal,
            }),
            page,
          ),
        signal,
      ),
  };
}

/** undefined si no es JSON: ningún esquema lo admite. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
