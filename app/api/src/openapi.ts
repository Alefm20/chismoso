import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { SESSION_SECURITY } from './core/auth/decorators.js';
import { SESSION_COOKIE } from './core/auth/session-token.js';

/** /docs no pasa por los guards: apagado salvo que se pida con API_DOCS=true. */
export const docsEnabled = (value: string | undefined = process.env.API_DOCS) => value === 'true';

// Única fuente de los contratos (DEC-027): web y plugin generan sus tipos de aquí.
export function buildOpenApi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Chismoso API')
    .setVersion('0.0.1')
    .addCookieAuth(SESSION_COOKIE, { type: 'apiKey', in: 'cookie' }, SESSION_SECURITY)
    .build();
  return SwaggerModule.createDocument(app, config);
}
