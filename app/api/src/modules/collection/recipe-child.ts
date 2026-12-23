// Programa que lee UNA web con su receta en un proceso aparte. Lo lanza
// recipe-process.ts con memoria y tiempo limitados y sin variables de entorno: lo
// que necesita llega por la entrada estándar, en una línea JSON.
// Esa entrada queda abierta: si se cierra es que el trabajador ha muerto, y este
// proceso termina en vez de seguir leyendo la web sin que nadie lo espere.
import { createInterface } from 'node:readline';
import { digestPage, type PageDigest } from './authoring/page-digest.js';
import { BLOCKED_STATUS, isChallengePage, StopRun } from './engine/page-visitor.js';
import { runRecipe } from './engine/run-recipe.js';
import { createSafeReader, RobotsBlockedError } from './reader/safe-reader.js';
import type { PageReader, Recipe, RunDeps, RunError } from './recipe/recipe.types.js';

export const READ_FLAG = '--leer-web';

/** Leer la web de una receta, o resumir una sola página para escribir una. */
export type ChildInput = { recipe: Recipe; browser?: { url: string; key: string } } | { page: string };
export type PageOutcome = { digest: PageDigest } | { problem: 'ROBOTS' | 'BLOCKED' | 'READ_FAILED' | 'PARSE'; status: number | null };

/** robots.txt detiene la lectura entera, como un bloqueo: no se prueba con otras páginas. */
export function stopAtRobots(reader: PageReader): { reader: PageReader; blocked: RunError[] } {
  const blocked: RunError[] = [];
  return {
    blocked,
    reader: {
      async readPage(url) {
        try {
          return await reader.readPage(url);
        } catch (err) {
          if (!(err instanceof RobotsBlockedError)) throw err;
          blocked.push({ code: 'ROBOTS', message: 'robots.txt no permite leer esta página', url });
          throw new StopRun('BLOCKED');
        }
      },
    },
  };
}

/** Lee una página y la resume. Un bloqueo o robots.txt se dice y no se rodea. */
export async function readOne(reader: PageReader, url: string): Promise<PageOutcome> {
  let page;
  try {
    page = await reader.readPage(url);
  } catch (err) {
    return { problem: err instanceof RobotsBlockedError ? 'ROBOTS' : 'READ_FAILED', status: null };
  }
  if (BLOCKED_STATUS.has(page.status) || isChallengePage(page.html)) return { problem: 'BLOCKED', status: page.status };
  if (page.status >= 500) return { problem: 'READ_FAILED', status: page.status };
  try {
    return { digest: digestPage(page) };
  } catch {
    return { problem: 'PARSE', status: page.status };
  }
}

/** Atiende una lectura y termina el proceso. Los tests le pasan su propio lector. */
export async function serve(deps: Partial<RunDeps> = {}): Promise<void> {
  const stop = new AbortController();
  process.on('SIGTERM', () => stop.abort());
  const lines = createInterface({ input: process.stdin });
  lines.once('close', () => process.exit(1));
  const [line] = (await new Promise<string[]>((resolve) => lines.once('line', (l) => resolve([l])))) as [string];
  const input = JSON.parse(line) as ChildInput;
  if ('page' in input) {
    const outcome = await readOne(deps.reader ?? createSafeReader(), input.page);
    process.stdout.write(JSON.stringify(outcome), () => process.exit(0));
    return;
  }
  const { recipe, browser } = input;
  if (browser) {
    process.env.MAXUN_API_URL = browser.url;
    process.env.MAXUN_API_KEY = browser.key;
  }
  const { reader, blocked } = stopAtRobots(deps.reader ?? createSafeReader({ minIntervalMs: recipe.limits.delayMs }));
  const { pages: _pages, ...result } = await runRecipe(recipe, { ...deps, reader, signal: stop.signal });
  const output = JSON.stringify({ ...result, errors: [...blocked, ...result.errors] });
  process.stdout.write(output, () => process.exit(0));
}

if (process.argv[2] === READ_FLAG) await serve();
