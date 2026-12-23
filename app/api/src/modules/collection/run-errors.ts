// Lo que se guarda y se enseña de un fallo: un código, un texto nuestro y la página si
// es de la tienda. Nunca el mensaje original, que puede llevar direcciones internas o
// trozos de la página.
import { AppError } from '../../core/errors/app-error.js';
import { isWebUrl } from '../market/market.schemas.js';
import type { ProcessFailure } from './recipe-process.js';
import { parseWebUrl, sameSite } from './recipe/site-url.js';
import type { RecipeReading } from './run-result.schema.js';

type EngineCode = RecipeReading['errors'][number]['code'];

const TEXT = {
  // Del motor.
  UNAVAILABLE: 'El lector con navegador (Maxun) no está disponible',
  UNCONFIRMED_END: 'No consta que el listado haya terminado: puede faltar algo',
  OFF_SITE: 'Un enlace lleva a otro sitio y no se sigue',
  ROBOTS: 'El sitio no permite la lectura automática (robots.txt)',
  BLOCKED: 'El sitio bloquea la lectura',
  HTTP: 'La página respondió con un error',
  READ_FAILED: 'No se pudo abrir la página',
  PARSE: 'No se pudo interpretar la página',
  NO_ITEMS: 'La página no tiene productos',
  NO_ID: 'Un producto no tiene referencia ni enlace propio',
  INCOMPLETE_ITEM: 'A un producto le falta un dato obligatorio',
  BAD_SKU: 'La referencia de un producto no es válida',
  ID_CONFLICT: 'Dos productos tienen la misma referencia y datos distintos',
  URL_MISMATCH: 'La ficha describe otro producto',
  REDIRECT: 'La ficha lleva a otra página que no sirve',
  TOO_MANY_SKIPPED: 'Demasiados productos ilegibles o retirados',
  MIN_ITEMS: 'Hay menos productos de los que espera la receta',
  // Del proceso que lee.
  ABORTED: 'La lectura se detuvo',
  TIMEOUT: 'La lectura tardó demasiado y se detuvo',
  CRASHED: 'La lectura pidió demasiada memoria o falló',
  TOO_BIG: 'La web devolvió demasiados datos',
  BAD_OUTPUT: 'La lectura devolvió datos que no son válidos',
  // De la ejecución.
  NO_APPROVED_RECIPE: 'El canal no puede leerse: está parado o no tiene una receta aprobada y activa',
  RECIPE_INVALID: 'La receta guardada no es válida',
  WRONG_SITE: 'La receta es de un sitio distinto al del canal',
  DENIED_SITE: 'Los términos de ese sitio prohíben la lectura automática',
  BLOCKED_TODAY: 'El sitio ya bloqueó una lectura hoy: se vuelve a probar mañana',
  SUPERSEDED: 'Hay una lectura más reciente de este canal',
  INTERRUPTED: 'La lectura se interrumpió antes de terminar',
  INTERNAL: 'Error interno al guardar la lectura',
  KILL_SWITCH: 'Detenida por la parada de emergencia',
  CANCELLED: 'Cancelada por una persona',
  CHANNEL_CHANGED: 'El canal se pausó o cambió de receta durante la lectura',
} satisfies Record<EngineCode | ProcessFailure, string> & Record<string, string>;

export type RunErrorCode = keyof typeof TEXT;
export type StoredError = { code: RunErrorCode; message: string; url: string | null; status?: number };

const MAX_ERRORS = 50;
const MAX_URL = 1000;

export const runError = (code: RunErrorCode): StoredError => ({ code, message: TEXT[code], url: null });

/** Dirección de la propia tienda que se puede guardar; si no, null. */
export function siteLink(url: string | null, siteUrl: string): string | null {
  if (url === null || url.length > MAX_URL || !isWebUrl(url)) return null;
  const parsed = parseWebUrl(url);
  return parsed && sameSite(parsed, siteUrl) ? parsed.toString() : null;
}

export function publicErrors(errors: RecipeReading['errors'], siteUrl: string): StoredError[] {
  return errors.slice(0, MAX_ERRORS).map(({ code, message, url }) => {
    const status = code === 'HTTP' || code === 'BLOCKED' ? /\b([1-5]\d\d)\b/.exec(message)?.[1] : undefined;
    return { ...runError(code), url: siteLink(url, siteUrl), ...(status ? { status: Number(status) } : {}) };
  });
}

/** Para el registro: el mensaje de un error de la base puede llevar los datos que se guardaban. */
export function errorName(err: unknown): string {
  if (err instanceof AppError) return err.code;
  const { name, code } = err as { name?: string; code?: unknown };
  return typeof code === 'string' ? `${name ?? 'Error'} ${code}` : (name ?? 'Error');
}

const RETRYABLE = new Set(['P2028', 'P2034']);

/** Repite una transacción que no llegó a empezar, no cupo en su tiempo o chocó con otra. Debe poder repetirse sin duplicar. */
export async function withRetry<T>(work: () => Promise<T>, attempts = 4): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await work();
    } catch (err) {
      if (n >= attempts || !RETRYABLE.has((err as { code?: string }).code ?? '')) throw err;
      await new Promise((r) => setTimeout(r, 250 * 2 ** n));
    }
  }
}
