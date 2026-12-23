import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { CompanySearchesService } from './company-searches.service.js';
import {
  launchAgentWebSearchSchema,
  launchCompanySearchSchema,
  type LaunchAgentWebSearchInput,
  type LaunchCompanySearchInput,
} from './company-searches.schemas.js';

@ApiTags('company-searches')
@Controller('company-searches')
export class CompanySearchesController {
  constructor(private readonly searches: CompanySearchesService) {}

  @Get('categories')
  categories() {
    return this.searches.categories();
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(launchCompanySearchSchema) })
  async launch(
    @Body(new ZodValidationPipe(launchCompanySearchSchema)) body: LaunchCompanySearchInput,
    @Req() req: Request,
  ) {
    return this.searches.launch(body, req.client ?? 'web');
  }

  @Get('runs/:id')
  async getRun(@Param('id') id: string) {
    return this.searches.getRun(id);
  }
}

// Búsqueda web del agente: la abre antes de usar WebSearch y la cierra con
// PATCH /runs/:id. Así el Centro de búsqueda la registra y la puede apagar.
@ApiTags('company-searches')
@Controller('agent-searches')
export class AgentSearchesController {
  constructor(private readonly searches: CompanySearchesService) {}

  @Post()
  @ApiBody({ schema: zodBodySchema(launchAgentWebSearchSchema) })
  async launch(
    @Body(new ZodValidationPipe(launchAgentWebSearchSchema)) body: LaunchAgentWebSearchInput,
    @Req() req: Request,
  ) {
    return this.searches.launchAgentWeb(body, req.client ?? 'web');
  }
}
