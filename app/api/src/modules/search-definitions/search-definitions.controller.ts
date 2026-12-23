import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { SearchDefinitionsService } from './search-definitions.service.js';
import {
  createSearchDefinitionSchema,
  reportRunResultSchema,
  triggerRunsSchema,
  updateSearchDefinitionSchema,
  type CreateSearchDefinitionInput,
  type ReportRunResultInput,
  type TriggerRunsInput,
  type UpdateSearchDefinitionInput,
} from './search-definitions.schemas.js';

@ApiTags('search-definitions')
@Controller('search-definitions')
export class SearchDefinitionsController {
  constructor(private readonly definitions: SearchDefinitionsService) {}

  @Get()
  async list() {
    return this.definitions.list();
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createSearchDefinitionSchema) })
  async create(
    @Body(new ZodValidationPipe(createSearchDefinitionSchema))
    body: CreateSearchDefinitionInput,
    @Req() req: Request,
  ) {
    return this.definitions.create(body, req.client ?? 'web');
  }

  @Patch(':id')
  @ApiBody({ schema: zodBodySchema(updateSearchDefinitionSchema) })
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateSearchDefinitionSchema))
    body: UpdateSearchDefinitionInput,
    @Req() req: Request,
  ) {
    return this.definitions.update(id, body, req.client ?? 'web');
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: Request) {
    await this.definitions.remove(id, req.client ?? 'web');
    return { ok: true };
  }

  @Get(':id/runs')
  async listRuns(@Param('id') id: string) {
    return this.definitions.listRuns(id);
  }

  // El activador lo fija quien llama: con la clave del plugin siempre es
  // AGENT (el agente no puede hacerse pasar por MANUAL); SCHEDULED solo lo
  // usa el worker internamente, no se acepta por HTTP.
  @Post(':id/runs')
  @ApiBody({ schema: zodBodySchema(triggerRunsSchema), required: false })
  async triggerRuns(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(triggerRunsSchema)) body: TriggerRunsInput,
    @Req() req: Request,
  ) {
    const client = req.client ?? 'web';
    return this.definitions.triggerRuns(id, client, client === 'plugin' ? 'AGENT' : body.trigger);
  }
}

@ApiTags('search-definitions')
@Controller('runs')
export class DiscoveryRunsController {
  constructor(private readonly definitions: SearchDefinitionsService) {}

  // Lanzamientos en curso y terminados en los últimos 15 min (bandeja de la web).
  @Get('activity')
  async activity() {
    return this.definitions.activity();
  }

  @Patch(':id')
  @ApiBody({ schema: zodBodySchema(reportRunResultSchema) })
  async reportResult(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reportRunResultSchema)) body: ReportRunResultInput,
  ) {
    return this.definitions.reportRunResult(id, body);
  }
}
