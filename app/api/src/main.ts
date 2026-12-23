import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { setBodyLimits } from './body-limits.js';
import { buildOpenApi, docsEnabled } from './openapi.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  setBodyLimits(app);
  // onModuleDestroy mata el subproceso de Claude del asistente al apagar.
  app.enableShutdownHooks();
  if (docsEnabled()) SwaggerModule.setup('docs', app, buildOpenApi(app));
  // Solo local (DEC-010): nunca escuchar en 0.0.0.0
  await app.listen(process.env.PORT ?? 4000, process.env.HOST ?? '127.0.0.1');
}
await bootstrap();
