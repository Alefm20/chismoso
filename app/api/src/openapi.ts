import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

// Única fuente de los contratos (DEC-027): web y plugin generan sus tipos de aquí.
export function buildOpenApi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('FindWork API')
    .setVersion('0.0.1')
    .build();
  return SwaggerModule.createDocument(app, config);
}
