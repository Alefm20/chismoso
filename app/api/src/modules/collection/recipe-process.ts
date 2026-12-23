// Lee una web en un proceso hijo (recipe-child.ts), como core/files/xlsx.ts: el HTML
// es ajeno, analizarlo es síncrono y puede agotar la memoria o no terminar nunca.
// Aquí cualquier fallo del hijo acaba en un RecipeProcessError y el trabajador sigue.
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { READ_FLAG, type ChildInput } from './recipe-child.js';
import type { Recipe } from './recipe/recipe.types.js';
import { parseReading, type RecipeReading } from './run-result.schema.js';

export type ProcessFailure = 'ABORTED' | 'TIMEOUT' | 'CRASHED' | 'TOO_BIG' | 'BAD_OUTPUT';

export class RecipeProcessError extends Error {
  constructor(readonly code: ProcessFailure) {
    super(`lectura en proceso aparte: ${code}`);
  }
}

export type ProcessOptions = {
  heapMb: number;
  /** Lo que se espera por encima de los minutos de la receta. */
  marginMs: number;
  /** Tras pedirle que pare, lo que se espera antes de cerrarlo a la fuerza. */
  graceMs: number;
  /** Con navegador: lo que tarda en borrar su robot. */
  browserGraceMs: number;
  /** Segundos de procesador; leer 5.000 páginas normales ocupa bastante menos. */
  cpuSeconds: number;
  maxOutputBytes: number;
  script: string;
  /** Opciones de Node: los tests lo ejecutan sin compilar. */
  nodeArgs: string[];
  args: string[];
};

const DEFAULTS: ProcessOptions = {
  heapMb: 500,
  marginMs: 30_000,
  graceMs: 3000,
  browserGraceMs: 30_000,
  cpuSeconds: 900,
  maxOutputBytes: 32 * 1024 * 1024,
  script: fileURLToPath(new URL('./recipe-child.js', import.meta.url)),
  nodeArgs: [],
  args: [READ_FLAG],
};

// Igual que en xlsx.ts: `ulimit -t` lo detiene aunque el trabajador ya no exista, y en
// Linux es el primero que cierra el sistema si falta memoria. `exec` conserva el pid.
const LAUNCH = 'ulimit -t "$0"; { echo 1000 > /proc/self/oom_score_adj; } 2>/dev/null; exec "$@"';

const children = new Set<ChildProcess>();
process.once('exit', () => {
  for (const child of children) child.kill('SIGKILL');
});

/** Lee la web de una receta. Los tests lo sustituyen por este token. */
export abstract class RecipeReader {
  abstract read(recipe: Recipe, signal: AbortSignal): Promise<RecipeReading>;
}

export class RecipeProcess extends RecipeReader {
  private readonly options: ProcessOptions;

  constructor(options: Partial<ProcessOptions> = {}) {
    super();
    this.options = { ...DEFAULTS, ...options };
  }

  async read(recipe: Recipe, signal: AbortSignal): Promise<RecipeReading> {
    if (signal.aborted) throw new RecipeProcessError('ABORTED');
    const output = await this.run(recipe, signal);
    let json: unknown;
    try {
      json = JSON.parse(output);
    } catch {
      throw new RecipeProcessError('BAD_OUTPUT');
    }
    const reading = parseReading(json, recipe.entryUrls[0]);
    if (!reading) throw new RecipeProcessError('BAD_OUTPUT');
    return reading;
  }

  private run(recipe: Recipe, signal: AbortSignal): Promise<string> {
    const { heapMb, marginMs, cpuSeconds, maxOutputBytes, script, nodeArgs, args } = this.options;
    const browser = recipe.method === 'browser';
    const input: ChildInput = { recipe };
    const { MAXUN_API_URL: url, MAXUN_API_KEY: key } = process.env;
    // La clave de Maxun, solo si la receta lo usa y nunca en el entorno del hijo.
    if (browser && url && key) input.browser = { url, key };
    return new Promise((resolve, reject) => {
      const child = spawn(
        '/bin/sh',
        ['-c', LAUNCH, String(cpuSeconds), process.execPath, `--max-old-space-size=${heapMb}`, ...nodeArgs, script, ...args],
        { env: {}, stdio: ['pipe', 'pipe', 'ignore'] },
      );
      children.add(child);
      const chunks: Buffer[] = [];
      let size = 0;
      let failure: ProcessFailure | null = null;
      let grace: NodeJS.Timeout | undefined;
      const kill = (reason: ProcessFailure) => {
        failure ??= reason;
        child.kill('SIGKILL');
      };
      const abort = () => {
        failure ??= 'ABORTED';
        child.kill('SIGTERM');
        grace = setTimeout(() => child.kill('SIGKILL'), browser ? this.options.browserGraceMs : this.options.graceMs);
      };
      const timer = setTimeout(() => kill('TIMEOUT'), recipe.limits.maxMinutes * 60_000 + marginMs);
      signal.addEventListener('abort', abort, { once: true });
      const finish = (done: () => void) => {
        clearTimeout(timer);
        clearTimeout(grace);
        signal.removeEventListener('abort', abort);
        children.delete(child);
        done();
      };
      child.stdin.on('error', () => undefined); // EPIPE si termina antes
      child.stdin.write(`${JSON.stringify(input)}\n`); // sin cerrarla: ver recipe-child.ts
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxOutputBytes) kill('TOO_BIG');
        else chunks.push(chunk);
      });
      child.on('error', () => finish(() => reject(new RecipeProcessError(failure ?? 'CRASHED'))));
      child.on('close', (code) =>
        finish(() => {
          if (failure === null && code === 0) resolve(Buffer.concat(chunks).toString('utf8'));
          else reject(new RecipeProcessError(failure ?? 'CRASHED'));
        }),
      );
    });
  }
}
