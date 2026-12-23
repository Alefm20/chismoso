// Carga la competencia documentada: node dist/seed-market.js <carpeta> [--esperar-tienda]
// Busca en la carpeta los dos Excel por su contenido. Se puede lanzar en cada arranque: lo ya
// cargado no se repite. Termina con código 0 y un resumen de recuentos, o con 1 y el motivo.
// Sin Excel también es 0. Con --esperar-tienda, si hay tienda configurada, espera a su lectura
// para unir también esos productos. Con el rol de la API, sin migraciones.
import { NestFactory } from '@nestjs/core';
import { AppError } from './core/errors/app-error.js';
import { MarketSeedService, SeedError } from './modules/market/market-seed.service.js';
import { SeedMarketModule } from './seed-market.module.js';

const WAIT = '--esperar-tienda';

// Como primer proceso del contenedor, Node no atiende estas señales por sí solo. Cortar es
// seguro: lo que falte lo hace el próximo arranque.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => process.exit(1));

async function main(args: string[]) {
  const waitForStore = args.includes(WAIT);
  const [folder, ...rest] = args.filter((a) => a !== WAIT);
  if (!folder || rest.length > 0 || folder.startsWith('--')) throw new SeedError('Uso: node dist/seed-market.js <carpeta con los Excel> [--esperar-tienda]');
  // abortOnError: false para dar el motivo aquí, no un volcado.
  const app = await NestFactory.createApplicationContext(SeedMarketModule, { logger: ['error', 'warn'], abortOnError: false }).catch((err: Error) => {
    // Falta una variable o no hay base: aún no se ha leído ningún dato.
    throw new SeedError(`no se puede empezar: ${err.message}`);
  });
  try {
    const done = await app.get(MarketSeedService).run(folder, { waitForStore });
    if ('mensaje' in done) console.log(done.mensaje);
    else {
      console.log(JSON.stringify(done, null, 2));
      if (done.aviso) console.warn(`Aviso: ${done.aviso}`);
    }
  } finally {
    await app.close();
  }
}

try {
  await main(process.argv.slice(2));
} catch (err) {
  // El texto de un error de la base puede llevar datos: de los que no son nuestros, solo su nombre y código.
  const { name, code } = err as { name?: string; code?: string };
  const reason = err instanceof SeedError || err instanceof AppError ? err.message : `error inesperado (${[name, code].filter(Boolean).join(' ')})`;
  console.error(`Carga de la competencia: ${reason}`);
  process.exitCode = 1;
}
