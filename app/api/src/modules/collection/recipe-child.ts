// Programa que lee UNA web con su receta en un proceso aparte. Lo lanza
// recipe-process.ts con memoria y tiempo limitados y sin variables de entorno: lo
// que necesita llega por la entrada estándar, en una línea JSON.
// Esa entrada queda abierta: si se cierra es que el trabajador ha muerto, y este
// proceso termina en vez de seguir leyendo la web sin que nadie lo espere.
import { createInterface } from 'node:readline';
import { StopRun } from './engine/page-visitor.js';
import { runRecipe } from './engine/run-recipe.js';
import { createSafeReader, RobotsBlockedError } from './reader/safe-reader.js';
import type { PageReader, Recipe, RunDeps, RunError } from './recipe/recipe.types.js';

export const READ_FLAG = '--leer-web';

export type ChildInput = { recipe: Recipe; browser?: { url: string; key: string } };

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

/** Atiende una lectura y termina el proceso. Los tests le pasan su propio lector. */
export async function serve(deps: Partial<RunDeps> = {}): Promise<void> {
  const stop = new AbortController();
  process.on('SIGTERM', () => stop.abort());
  const lines = createInterface({ input: process.stdin });
  lines.once('close', () => process.exit(1));
  const [line] = (await new Promise<string[]>((resolve) => lines.once('line', (l) => resolve([l])))) as [string];
  const { recipe, browser } = JSON.parse(line) as ChildInput;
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
