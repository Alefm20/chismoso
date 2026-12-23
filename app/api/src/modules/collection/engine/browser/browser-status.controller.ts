// Estado del lector con navegador (Maxun) para Ajustes. Solo dice cuál de los tres es: ni la
// dirección, ni la clave, ni el motivo del fallo, que puede nombrar equipos de la red interna.
import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RequirePermission } from '../../../../core/auth/decorators.js';
import { zodBodySchema } from '../../../../core/common/zod-openapi.js';
import { browserStatus, type BrowserStatus } from './maxun-client.js';

export const BrowserStatusSchema = z.object({
  status: z.enum(['CONECTADO', 'SIN_CONFIGURAR', 'CAIDO']).describe('SIN_CONFIGURAR: falta la dirección o la clave, o no valen. CAIDO: no contesta bien o rechaza la clave'),
});

@ApiTags('collection')
@Controller('collection')
export class BrowserStatusController {
  @Get('browser-status')
  @RequirePermission('canales.ver')
  @ApiOkResponse({ schema: zodBodySchema(BrowserStatusSchema) })
  async get(): Promise<{ status: BrowserStatus }> {
    return { status: await browserStatus() };
  }
}
