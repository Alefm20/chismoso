import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { buildOpenApi } from './openapi.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // onModuleDestroy mata el subproceso de Claude del asistente al apagar.
  app.enableShutdownHooks();
  // /docs no pasa por los guards: solo en desarrollo.
  if (process.env.NODE_ENV !== 'production') SwaggerModule.setup('docs', app, buildOpenApi(app));
  // Solo local (DEC-010): nunca escuchar en 0.0.0.0
  await app.listen(process.env.PORT ?? 4000, process.env.HOST ?? '127.0.0.1');
}
await bootstrap();
