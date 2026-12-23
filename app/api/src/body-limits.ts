import type { NestExpressApplication } from '@nestjs/platform-express';

/** Ruta que recibe un archivo dentro del JSON (.xlsx en base64 o CSV). */
const FILE_IN_JSON = /^\/fx\/rates\/import\/?(?:\?|$)/i;

/**
 * El cuerpo JSON admite 100 kB, salvo en la importación de tasas, que admite 3 MB.
 * Se lee antes de comprobar la sesión: por eso no se amplía para todas las rutas.
 * Hay que llamarla antes de escuchar.
 */
export function setBodyLimits(app: NestExpressApplication): void {
  app.useBodyParser('json', {
    limit: '3mb',
    type: (req) => FILE_IN_JSON.test(req.url ?? '') && /^application\/json\b/i.test(req.headers['content-type'] ?? ''),
  });
  // Con uno propio, Nest ya no pone el suyo: este es el de las demás rutas.
  app.useBodyParser('json');
}
