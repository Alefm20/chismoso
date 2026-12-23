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
    // Los CV que suben los tests no van a storage/resumes (los datos de la
    // persona): dotenv no pisa variables ya definidas.
    env: {
      // Correo simulado en todos los e2e: dotenv no pisa variables ya definidas,
      // así que un .env local con GOOGLE_* no activa el sender real de Gmail.
      // mail.e2e fija sus propios GOOGLE_* y el sender Gmail a propósito.
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REDIRECT_URI: '',
      MAIL_TOKEN_ENC_KEY: '',
      RESUME_STORAGE_DIR: join(tmpdir(), 'findwork-e2e-resumes'),
      // Que las skills del chat no dependan del .env local.
      ASSISTANT_PLUGIN_DIR: '../findwork-claude',
    },
    // Todos los specs comparten findwork_test (Postgres real, DEC-028); en
    // paralelo, el cleanup sin filtro de un spec puede borrar filas que
    // otro spec está usando a mitad de camino. Secuencial evita la carrera.
    fileParallelism: false,
  },
});
