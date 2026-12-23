import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { Agent, request } from 'undici';
import { z } from 'zod';

// Único archivo que conoce la API de Maxun (/api/sdk, documentación consultada
// el 2026-12-23). HIPÓTESIS, a probar con un Maxun real en S9-B:
// - al crear, el identificador llega en data.recording_meta.id;
// - la consulta de una ejecución tiene la misma forma que execute;
// - el HTML conserva los <script> de JSON-LD;
// - la URL final, si la informa, llega en data.data.url.
// Si la forma no coincide se lanza un error claro, nunca se adivina.
//
// RED AISLADA: el navegador de Maxun resuelve nombres y carga recursos por su
// cuenta; el control de direcciones internas del lector seguro no llega ahí.
// Maxun debe correr en una red sin acceso a la base de datos, a la API ni a la
// red interna (S9-B).
//
// Maxun lee una dirección con un robot de tipo «scrape»: se crea uno temporal
// por página y se borra al terminar. No se usan su programación ni sus modos
// para evitar bloqueos.
const ROBOTS = '/api/sdk/robots';
const STATUS = '/api/sdk/status';
const POLL_MS = 2_000;
const RENDER_TIMEOUT_MS = 120_000;
const CREATE_TIMEOUT_MS = 15_000;
const SHORT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 5_000_000;
/** Páginas con «ya existía» sin leer ninguna entre medias: falla Maxun. */
const MAX_EXISTING = 3;
/** No se llegó a conectar: Maxun no recibió nada. */
const NOT_CONNECTED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

// `request` no sigue redirecciones (la clave no sale de MAXUN_API_URL) ni
// descomprime (el tope vale para lo que acaba en memoria).
const dispatcher = new Agent({ maxResponseSize: MAX_RESPONSE_BYTES });
const logger = new Logger('MaxunClient');

export type BrowserStatus = 'CONECTADO' | 'SIN_CONFIGURAR' | 'CAIDO';

/** El problema es de Maxun (sin configurar, caído, contesta mal), no de la tienda: se deja de leer. */
export class BrowserUnavailableError extends Error {
  override readonly name = 'BrowserUnavailableError';

  constructor(
    message: string,
    /** Maxun pudo llegar a hacer lo pedido aunque la respuesta sea un fallo. */
    readonly maybeDone = false,
  ) {
    super(message);
  }
}

/** Maxun no pudo con esta página; otras pueden ir bien. */
export class BrowserPageError extends Error {
  override readonly name = 'BrowserPageError';
}

export interface RenderedPage {
  html: string;
  /** Dirección en la que acabó el navegador; null si Maxun no la dice. */
  finalUrl: string | null;
}

export interface MaxunClient {
  renderPage(url: string, signal?: AbortSignal): Promise<RenderedPage>;
}

export interface MaxunDeps {
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  createTimeoutMs?: number;
  /** Espera entre consultas de una ejecución en marcha. */
  pollMs?: number;
}

interface Config {
  baseUrl: string;
  apiKey: string;
}

// Los identificadores van en la ruta: nada que pueda cambiarla.
const idSchema = z.string().regex(/^[\w-]{1,100}$/);

const robotSchema = z.object({
  existing: z.boolean().nullish(),
  data: z.object({
    existing: z.boolean().nullish(),
    recording_meta: z.object({
      id: idSchema,
      name: z.string().nullish(),
      url: z.string().nullish(),
    }),
  }),
});

const runningSchema = z.object({
  status: z.literal('running'),
  runId: idSchema,
});
const finishedSchema = z.object({
  status: z.string().refine((status) => status !== 'running'),
  data: z.unknown().optional(),
});
const runSchema = z.object({ data: z.union([runningSchema, finishedSchema]) });
type RunningRun = z.infer<typeof runningSchema>;
type FinishedRun = z.infer<typeof finishedSchema>;
type Run = RunningRun | FinishedRun;

const isRunning = (run: Run): run is RunningRun => run.status === 'running';

const contentSchema = z.object({
  html: z.union([
    z.string(),
    z.tuple([z.object({ content: z.string() })]).transform(([p]) => p.content),
  ]),
  url: z.string().nullish(),
});

// Los mensajes nunca incluyen los valores: pueden llevar secretos.
function readConfig(env: Record<string, string | undefined>): Config {
  const apiUrl = env.MAXUN_API_URL?.trim();
  const apiKey = env.MAXUN_API_KEY?.trim();
  if (!apiUrl || !apiKey) {
    const missing = [
      !apiUrl && 'MAXUN_API_URL',
      !apiKey && 'MAXUN_API_KEY',
    ].filter(Boolean);
    throw new BrowserUnavailableError(
      `el lector con navegador no está configurado: falta ${missing.join(' y ')}`,
    );
  }
  const url = URL.parse(apiUrl);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new BrowserUnavailableError(
      'MAXUN_API_URL no es una dirección http(s) sin usuario ni contraseña',
    );
  }
  if (!/^[\x21-\x7e]+$/.test(apiKey))
    throw new BrowserUnavailableError('MAXUN_API_KEY no es una clave válida');
  return { baseUrl: url.origin + url.pathname.replace(/\/+$/, ''), apiKey };
}

function interrupted(signal: AbortSignal): BrowserPageError {
  const timedOut = (signal.reason as Error)?.name === 'TimeoutError';
  return new BrowserPageError(
    timedOut ? 'Maxun tardó demasiado en contestar' : 'lectura cancelada',
  );
}

/** Solo devuelve respuestas 2xx. Los errores no copian lo que contesta Maxun. */
async function call(
  config: Config,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  signal: AbortSignal,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; text: string }> {
  let status: number;
  let text: string;
  try {
    const response = await request(config.baseUrl + path, {
      method,
      headers: {
        ...headers,
        'x-api-key': config.apiKey,
        accept: 'application/json',
        ...(payload !== undefined && { 'content-type': 'application/json' }),
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal,
      dispatcher,
    });
    status = response.statusCode;
    text = await response.body.text();
  } catch (err) {
    if (signal.aborted) throw interrupted(signal);
    const code = (err as { code?: string }).code;
    if (code === 'UND_ERR_RES_EXCEEDED_MAX_SIZE')
      throw new BrowserPageError('la respuesta de Maxun supera los 5 MB');
    throw new BrowserUnavailableError(
      `no se puede conectar con Maxun (${code ?? 'error de red'})`,
      !NOT_CONNECTED.has(code ?? ''),
    );
  }
  if (status === 401 || status === 403)
    throw new BrowserUnavailableError(`Maxun rechaza la clave (${status})`);
  if (status === 404 && (path === ROBOTS || path === STATUS))
    throw new BrowserUnavailableError(
      'Maxun no reconoce la petición (404): revisa MAXUN_API_URL y su versión',
    );
  if (status < 200 || status >= 300)
    throw new BrowserUnavailableError(
      `Maxun respondió ${status}`,
      status >= 500,
    );
  return { status, text };
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new BrowserUnavailableError(
      'la respuesta de Maxun no tiene la forma esperada',
    );
  return result.data;
}

function parseText<T>(schema: z.ZodType<T>, text: string): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Se queda en undefined: `parse` lo rechaza.
  }
  return parse(schema, value);
}

/** Limpieza en Maxun: si falla se avisa, sin tapar el resultado ni el error original. */
async function cleanUp(
  config: Config,
  method: 'POST' | 'DELETE',
  path: string,
) {
  try {
    await call(config, method, path, AbortSignal.timeout(SHORT_TIMEOUT_MS));
  } catch (err) {
    logger.warn(
      `no se pudo limpiar en Maxun (${method} ${path}): ${(err as Error).message}`,
    );
  }
}

const sameUrl = (a: string, b: string) =>
  URL.parse(a)?.href === URL.parse(b)?.href;

/**
 * Crea el robot y devuelve su ruta. No se cancela a medias: sin el
 * identificador no se podría borrar. Solo vale un robot recién creado (201) y
 * con lo que se pidió: cualquier otro es de alguien y ni se ejecuta ni se borra.
 * Si pudo quedar uno sin borrar, su nombre va al registro. `undefined`: Maxun
 * contestó con un robot que ya existía.
 */
async function createRobot(
  config: Config,
  url: string,
  timeoutMs: number,
): Promise<string | undefined> {
  const name = `chismoso-${randomUUID()}`;
  const lost = (err: unknown) => {
    const { message } = err as Error;
    logger.warn(`puede quedar en Maxun el robot «${name}»: ${message}`);
    return new BrowserUnavailableError(message);
  };
  const created = await call(
    config,
    'POST',
    ROBOTS,
    AbortSignal.timeout(timeoutMs),
    {
      meta: { name, type: 'scrape', url, formats: ['html'] },
      workflow: [],
    },
  ).catch((err: unknown) => {
    // Sin respuesta a tiempo, con la conexión cortada o con un 5xx pudo
    // crearse; con un rechazo claro (4xx) o sin llegar a conectar, no.
    const rejected = err instanceof BrowserUnavailableError && !err.maybeDone;
    throw rejected ? err : lost(err);
  });
  let robot: z.infer<typeof robotSchema>;
  try {
    robot = parseText(robotSchema, created.text);
  } catch (err) {
    throw lost(err);
  }
  if (robot.existing || robot.data.existing) return undefined;
  const meta = robot.data.recording_meta;
  if (
    created.status !== 201 ||
    (meta.name && meta.name !== name) ||
    (meta.url && !sameUrl(meta.url, url))
  )
    throw lost(
      new Error(
        'Maxun devolvió un robot que no es el que se pidió crear: no se usa',
      ),
    );
  return `${ROBOTS}/${meta.id}`;
}

async function waitForRun(
  config: Config,
  robotPath: string,
  runId: string,
  pollMs: number,
  signal: AbortSignal,
): Promise<FinishedRun> {
  const path = `${robotPath}/runs/${runId}`;
  try {
    for (;;) {
      await delay(pollMs, undefined, { signal }).catch(() => {
        throw interrupted(signal);
      });
      const { text } = await call(config, 'GET', path, signal);
      const run = parseText(runSchema, text);
      if (!isRunning(run.data)) return run.data;
    }
  } catch (err) {
    // Se deja de esperar sin saber que haya terminado: que no siga leyendo.
    await cleanUp(config, 'POST', `${path}/abort`);
    throw err;
  }
}

export function createMaxunClient(deps: MaxunDeps = {}): MaxunClient {
  let existing = 0; // desde la última página leída
  return {
    async renderPage(url, cancel) {
      const config = readConfig(deps.env ?? process.env);
      const timeout = AbortSignal.timeout(deps.timeoutMs ?? RENDER_TIMEOUT_MS);
      const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;

      if (signal.aborted) throw interrupted(signal);
      const robotPath = await createRobot(
        config,
        url,
        deps.createTimeoutMs ?? CREATE_TIMEOUT_MS,
      );
      if (!robotPath) {
        const message = 'Maxun devolvió un robot que ya existía: no se usa';
        throw ++existing < MAX_EXISTING
          ? new BrowserPageError(message)
          : new BrowserUnavailableError(message);
      }
      try {
        if (signal.aborted) throw interrupted(signal);
        const executed = await call(
          config,
          'POST',
          `${robotPath}/execute`,
          signal,
          { wait: true },
          { 'x-run-source': 'cli' },
        );
        let run: Run = parseText(runSchema, executed.text).data;
        if (isRunning(run))
          run = await waitForRun(
            config,
            robotPath,
            run.runId,
            deps.pollMs ?? POLL_MS,
            signal,
          );
        if (run.status !== 'success')
          throw new BrowserPageError('Maxun no terminó de leer la página');
        const { html, url: finalUrl } = parse(contentSchema, run.data);
        if (!html.trim())
          throw new BrowserPageError('Maxun devolvió la página vacía');
        existing = 0;
        return { html, finalUrl: finalUrl ?? null };
      } finally {
        await cleanUp(config, 'DELETE', robotPath);
      }
    },
  };
}

/** No lanza: un fallo de Maxun es un estado, no un error de la aplicación. */
export async function browserStatus(
  deps: MaxunDeps = {},
  cancel?: AbortSignal,
): Promise<BrowserStatus> {
  let config: Config;
  try {
    config = readConfig(deps.env ?? process.env);
  } catch {
    return 'SIN_CONFIGURAR';
  }
  try {
    const timeout = AbortSignal.timeout(deps.timeoutMs ?? SHORT_TIMEOUT_MS);
    const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;
    await call(config, 'GET', STATUS, signal);
    return 'CONECTADO';
  } catch {
    return 'CAIDO';
  }
}
