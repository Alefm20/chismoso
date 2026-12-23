// Lectura de .xlsx para toda la API. El archivo se abre en un proceso hijo con
// memoria y tiempo limitados (xlsx-child.ts): exceljs trabaja de forma síncrona y un
// archivo preparado puede bloquearlo o agotar su memoria. Un worker_thread no basta:
// al quedarse sin memoria se lleva el proceso entero. Aquí, cualquier fallo del hijo
// acaba en un ImportFileError y la API sigue atendiendo.
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Logger } from '@nestjs/common';
import {
  IMPORT_ERRORS, ImportFileError, MAX_CELL_TEXT, MAX_OUTPUT_BYTES, RUN_FLAG,
  type ReadErrorCode, type ReadOptions, type Scalar,
} from './xlsx-child.js';

export { ImportFileError, MAX_CELL_TEXT, type ReadOptions, type Scalar };

/** Fila con algo escrito. Las vacías no vienen: su número salta. */
export type XlsxRow = {
  /** Número de fila en la hoja (1 = primera). */
  row: number;
  /** Valores desde la columna A. Un texto de más de MAX_CELL_TEXT llega cortado a uno más; una fecha imposible, como Invalid Date. */
  cells: Scalar[];
  /** Formato de Excel de las celdas numéricas con ceros seguidos (00000), por posición en `cells`. */
  formats: Map<number, string>;
};
export type XlsxSheet = {
  name: string;
  hidden: boolean;
  /** Última fila con algo, aunque pase de `maxRows`. */
  rowCount: number;
  /** false: la hoja tiene más filas o más contenido de lo que se lee. */
  complete: boolean;
  rows: XlsxRow[];
};

type Limits = {
  heapMb: number;
  timeoutMs: number;
  /** Lecturas a la vez y, además, en espera. */
  parallel: number;
  queue: number;
  script: string;
};

// Un .ts si la API se ejecuta sin compilar (tests); en dist, el .js.
const SCRIPT = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './xlsx-child.ts' : './xlsx-child.js', import.meta.url));
const DEFAULTS: Limits = { heapMb: 384, timeoutMs: 15_000, parallel: 1, queue: 4, script: SCRIPT };

// `ulimit -t` (segundos de CPU) detiene al hijo aunque la API muera de golpe y no
// pueda hacerlo ella. En Linux se ofrece además como primer proceso que cerrar si al
// contenedor le falta memoria. `exec` conserva el pid, así que se le puede cerrar.
const LAUNCH = 'ulimit -t "$0"; { echo 1000 > /proc/self/oom_score_adj; } 2>/dev/null; exec "$@"';

const children = new Set<ChildProcess>();
process.once('exit', () => {
  for (const child of children) child.kill('SIGKILL');
});

const unreadable = () =>
  new ImportFileError('IMPORT_UNREADABLE', 'No se pudo leer el Excel: pide demasiada memoria o tiempo. Copia solo los datos en un libro nuevo y vuelve a subirlo');

export class XlsxReader {
  private readonly limits: Limits;
  private readonly logger = new Logger('XlsxReader');
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(limits: Partial<Limits> = {}) {
    this.limits = { ...DEFAULTS, ...limits };
  }

  /** Lanza ImportFileError con código estable; IMPORT_BUSY si ya hay demasiadas lecturas. */
  async read(buffer: Buffer, options: ReadOptions): Promise<XlsxSheet[]> {
    await this.enter();
    let output: string;
    try {
      output = await this.run(buffer, options);
    } finally {
      this.leave();
    }
    const result = decode(output, options);
    if (result === null) throw this.failed('respuesta no válida');
    if ('error' in result) throw new ImportFileError(result.error, IMPORT_ERRORS[result.error]);
    return result.sheets;
  }

  private async enter(): Promise<void> {
    if (this.running < this.limits.parallel) {
      this.running++;
      return;
    }
    if (this.waiting.length >= this.limits.queue) {
      throw new ImportFileError('IMPORT_BUSY', 'Se están leyendo otros archivos: prueba de nuevo en un minuto');
    }
    // Quien termina cede su sitio: `running` no cambia.
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private leave(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.running--;
  }

  private failed(reason: string): ImportFileError {
    this.logger.warn(`Lectura de Excel interrumpida: ${reason}`);
    return unreadable();
  }

  private run(buffer: Buffer, options: ReadOptions): Promise<string> {
    const { heapMb, timeoutMs, script } = this.limits;
    return new Promise((resolve, reject) => {
      const cpuSeconds = String(Math.ceil(timeoutMs / 1000) + 5);
      const child = spawn(
        '/bin/sh',
        ['-c', LAUNCH, cpuSeconds, process.execPath, `--max-old-space-size=${heapMb}`, script, RUN_FLAG, JSON.stringify(options)],
        { env: {}, stdio: ['pipe', 'pipe', 'ignore'] }, // sin ninguna variable de la API
      );
      children.add(child);
      const chunks: Buffer[] = [];
      let size = 0;
      let stopped: string | null = null;
      const stop = (reason: string) => {
        stopped ??= reason;
        child.kill('SIGKILL');
      };
      const timer = setTimeout(() => stop('tiempo agotado'), timeoutMs);
      const finish = (done: () => void) => {
        clearTimeout(timer);
        children.delete(child);
        done();
      };
      child.stdin.on('error', () => undefined); // EPIPE si termina antes de leerlo todo
      child.stdin.end(buffer);
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_OUTPUT_BYTES + 1024 * 1024) stop('respuesta demasiado grande');
        else chunks.push(chunk);
      });
      child.on('error', (err) => finish(() => reject(this.failed(err.message))));
      child.on('close', (code, signal) =>
        finish(() => {
          if (stopped === null && code === 0) resolve(Buffer.concat(chunks).toString('utf8'));
          else reject(this.failed(stopped ?? `salida ${code ?? signal}`));
        }),
      );
    });
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** Lo que devuelve el hijo se comprueba entero: null si algo no tiene la forma acordada. */
function decode(output: string, options: ReadOptions): { sheets: XlsxSheet[] } | { error: ReadErrorCode } | null {
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    return null;
  }
  if (!isObject(json)) return null;
  if (typeof json.error === 'string') return Object.hasOwn(IMPORT_ERRORS, json.error) ? { error: json.error as ReadErrorCode } : null;
  if (!Array.isArray(json.sheets)) return null;
  const sheets: XlsxSheet[] = [];
  for (const s of json.sheets as unknown[]) {
    if (!isObject(s) || typeof s.name !== 'string' || typeof s.hidden !== 'boolean' || !isCount(s.rowCount) || typeof s.complete !== 'boolean' || !Array.isArray(s.rows)) return null;
    const rows: XlsxRow[] = [];
    for (const r of s.rows as unknown[]) {
      const row = decodeRow(r, options);
      if (!row || row.row <= (rows.at(-1)?.row ?? 0)) return null;
      rows.push(row);
    }
    sheets.push({ name: s.name, hidden: s.hidden, rowCount: s.rowCount, complete: s.complete, rows });
  }
  return { sheets };
}

function decodeRow(value: unknown, { maxRows, maxColumns }: ReadOptions): XlsxRow | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [row, wire] = value as [unknown, unknown];
  if (!isCount(row) || row > maxRows || !Array.isArray(wire) || wire.length > maxColumns) return null;
  const formats = new Map<number, string>();
  const cells: Scalar[] = [];
  for (const cell of wire as unknown[]) {
    if (cell === null || typeof cell === 'number' || typeof cell === 'boolean') cells.push(cell);
    else if (typeof cell === 'string' && cell.length <= MAX_CELL_TEXT + 1) cells.push(cell);
    else if (isObject(cell) && (cell.d === null || typeof cell.d === 'number')) cells.push(new Date(cell.d ?? NaN));
    else if (isObject(cell) && typeof cell.n === 'number' && typeof cell.f === 'string') {
      formats.set(cells.length, cell.f);
      cells.push(cell.n);
    } else return null;
  }
  return { row, cells, formats };
}

const shared = new XlsxReader();

/** Hojas de un .xlsx con sus celdas ya convertidas. Un solo turno para toda la API. */
export const readXlsx = (buffer: Buffer, options: ReadOptions): Promise<XlsxSheet[]> => shared.read(buffer, options);
