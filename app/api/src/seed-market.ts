// Carga la competencia documentada: node dist/seed-market.js <carpeta>
// Busca en la carpeta los dos Excel por su contenido. Se puede repetir. Termina con código
// 0 y un resumen de recuentos, o con 1 y el motivo. Con el rol de la API, sin migraciones.
import { NestFactory } from '@nestjs/core';
import { AppError } from './core/errors/app-error.js';
import { MarketSeedService, SeedError } from './modules/market/market-seed.service.js';
import { SeedMarketModule } from './seed-market.module.js';

async function main(folder: string | undefined) {
  if (!folder) throw new SeedError('Uso: node dist/seed-market.js <carpeta con los Excel>');
  // abortOnError: false para dar el motivo aquí, no un volcado.
  const app = await NestFactory.createApplicationContext(SeedMarketModule, { logger: ['error', 'warn'], abortOnError: false }).catch((err: Error) => {
    // Falta una variable o no hay base: aún no se ha leído ningún dato.
    throw new SeedError(`no se puede empezar: ${err.message}`);
  });
  try {
    console.log(JSON.stringify(await app.get(MarketSeedService).run(folder), null, 2));
  } finally {
    await app.close();
  }
}

try {
  await main(process.argv[2]);
} catch (err) {
  // El texto de un error de la base puede llevar datos: de los que no son nuestros, solo su nombre y código.
  const { name, code } = err as { name?: string; code?: string };
  const reason = err instanceof SeedError || err instanceof AppError ? err.message : `error inesperado (${[name, code].filter(Boolean).join(' ')})`;
  console.error(`Carga de la competencia: ${reason}`);
  process.exitCode = 1;
}
