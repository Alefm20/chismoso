import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    setupFiles: ['dotenv/config'],
    // Los adjuntos que suben los tests no van a storage/resumes (los datos de
    // la persona): dotenv no pisa variables ya definidas.
    env: {
      RESUME_STORAGE_DIR: join(tmpdir(), 'chismoso-e2e-adjuntos'),
      // Que las skills del chat no dependan del .env local.
      ASSISTANT_PLUGIN_DIR: '../claude',
    },
    // Todos los specs comparten la base de pruebas (Postgres real, DEC-028); en
    // paralelo, el cleanup sin filtro de un spec puede borrar filas que
    // otro spec está usando a mitad de camino. Secuencial evita la carrera.
    fileParallelism: false,
  },
});
