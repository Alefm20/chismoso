// El hijo de verdad, sin compilar, contra un sitio local: el lector seguro rechaza
// 127.0.0.1, así que solo se cambia el destino de la conexión (como shop-and-maxun).
// Argumentos: puerto y, si se quiere, `hang`, `memory`, `env` o `bad` para portarse mal.
import { fetch as undiciFetch } from 'undici';
import { serve } from '../../src/modules/collection/recipe-child.js';
import { createSafeReader, type SafeReaderDeps } from '../../src/modules/collection/reader/safe-reader.js';

const [port, mode] = process.argv.slice(2);
if (mode === 'hang') for (;;);
if (mode === 'memory') {
  const all: string[][] = [];
  for (;;) all.push(Array.from({ length: 100_000 }, (_, i) => `texto ${i} ${all.length}`));
}
if (mode === 'env' || mode === 'bad') {
  process.stdout.write(JSON.stringify(mode === 'env' ? process.env : { items: [{ html: '<p>' }] }), () => process.exit(0));
} else {
  const fetchImpl: SafeReaderDeps['fetchImpl'] = (url, { dispatcher: _omitted, ...init }) => {
    const target = new URL(url);
    const headers = { ...(init.headers as Record<string, string>), 'x-sitio': target.host };
    return undiciFetch(`http://127.0.0.1:${port}${target.pathname}${target.search}`, { ...init, headers } as never) as unknown as Promise<Response>;
  };
  await serve({ reader: createSafeReader({ fetchImpl, sleep: async () => undefined }), sleep: async () => undefined });
}
