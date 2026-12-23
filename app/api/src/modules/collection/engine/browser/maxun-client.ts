import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Agent, request } from 'undici';
import { z } from 'zod';

// Único archivo que conoce la API de Maxun. HIPÓTESIS sin confirmar con su
// documentación vigente: las rutas /api/sdk/robots, la forma de sus respuestas
// y GET /api/robots. La cabecera x-api-key viene del cliente anterior.
//
// Maxun lee una dirección con un robot de tipo «scrape»: se crea uno temporal
// por página y se borra al terminar. No se usan su programación ni sus modos
// para evitar bloqueos.
const RENDER_TIMEOUT_MS = 120_000;
const SHORT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 5_000_000;

// `request` no sigue redirecciones (la clave no sale de MAXUN_API_URL) ni
// descomprime (el tope vale para lo que acaba en memoria).
const dispatcher = new Agent({ maxResponseSize: MAX_RESPONSE_BYTES });
const logger = new Logger('MaxunClient');

export type BrowserStatus = 'CONECTADO' | 'SIN_CONFIGURAR' | 'CAIDO';

/** Maxun no está configurado, no contesta o rechaza la clave: ninguna página se podrá leer. */
export class BrowserUnavailableError extends Error {
  override readonly name = 'BrowserUnavailableError';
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
}

interface Config {
  baseUrl: string;
  apiKey: string;
}

const robotSchema = z.object({
  data: z.object({
    recording_meta: z.object({ id: z.string().regex(/^[\w-]{1,100}$/) }),
  }),
});

const runSchema = z.object({
  data: z.object({ status: z.string(), data: z.unknown() }),
});

const contentSchema = z.object({
  html: z.union([
    z.string(),
    z.tuple([z.object({ content: z.string() })]).transform(([p]) => p.content),
  ]),
  url: z.string().optional(),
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

/** Texto de la respuesta. Los errores no copian lo que contesta Maxun. */
async function call(
  config: Config,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  signal: AbortSignal,
  payload?: unknown,
): Promise<string> {
  let status: number;
  let text: string;
  try {
    const response = await request(config.baseUrl + path, {
      method,
      headers: {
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
    if (signal.aborted) {
      const timedOut = (signal.reason as Error)?.name === 'TimeoutError';
      throw new BrowserPageError(
        timedOut ? 'Maxun tardó demasiado en contestar' : 'lectura cancelada',
      );
    }
    const code = (err as { code?: string }).code;
    if (code === 'UND_ERR_RES_EXCEEDED_MAX_SIZE')
      throw new BrowserPageError('la respuesta de Maxun supera los 5 MB');
    throw new BrowserUnavailableError(
      `no se puede conectar con Maxun (${code ?? 'error de red'})`,
    );
  }
  if (status === 401 || status === 403)
    throw new BrowserUnavailableError(`Maxun rechaza la clave (${status})`);
  if (status === 404)
    throw new BrowserUnavailableError(
      'Maxun no reconoce la petición (404): revisa MAXUN_API_URL y su versión',
    );
  if (status < 200 || status >= 300)
    throw new BrowserPageError(`Maxun respondió ${status}`);
  return text;
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new BrowserPageError(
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

async function deleteRobot(config: Config, id: string) {
  try {
    const signal = AbortSignal.timeout(SHORT_TIMEOUT_MS);
    await call(config, 'DELETE', `/api/sdk/robots/${id}`, signal);
  } catch (err) {
    logger.warn(
      `no se pudo borrar el robot temporal ${id}: ${(err as Error).message}`,
    );
  }
}

export function createMaxunClient(deps: MaxunDeps = {}): MaxunClient {
  return {
    async renderPage(url, cancel) {
      const config = readConfig(deps.env ?? process.env);
      const timeout = AbortSignal.timeout(deps.timeoutMs ?? RENDER_TIMEOUT_MS);
      const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;

      const name = `chismoso-${randomUUID()}`;
      const created = await call(config, 'POST', '/api/sdk/robots', signal, {
        meta: { name, type: 'scrape', url, formats: ['html'] },
        workflow: [],
      });
      const { id } = parseText(robotSchema, created).data.recording_meta;
      try {
        const path = `/api/sdk/robots/${id}/execute`;
        const executed = await call(config, 'POST', path, signal);
        const run = parseText(runSchema, executed).data;
        if (run.status !== 'success')
          throw new BrowserPageError('Maxun no terminó de leer la página');
        const { html, url: finalUrl } = parse(contentSchema, run.data);
        if (!html.trim())
          throw new BrowserPageError('Maxun devolvió la página vacía');
        return { html, finalUrl: finalUrl ?? null };
      } finally {
        await deleteRobot(config, id);
      }
    },
  };
}

/** No lanza: un fallo de Maxun es un estado, no un error de la aplicación. */
export async function browserStatus(
  deps: MaxunDeps = {},
): Promise<BrowserStatus> {
  let config: Config;
  try {
    config = readConfig(deps.env ?? process.env);
  } catch {
    return 'SIN_CONFIGURAR';
  }
  try {
    const signal = AbortSignal.timeout(deps.timeoutMs ?? SHORT_TIMEOUT_MS);
    await call(config, 'GET', '/api/robots', signal);
    return 'CONECTADO';
  } catch {
    return 'CAIDO';
  }
}
