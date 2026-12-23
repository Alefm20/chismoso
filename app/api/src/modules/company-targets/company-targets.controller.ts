import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { ZodApiQuery, zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { CompanyTargetsService } from './company-targets.service.js';
import { CompanyOutreachService } from './company-outreach.service.js';
import {
  companyResearchSchema,
  createCompanyTargetSchema,
  listCompanyTargetsQuerySchema,
  mapCompanyTargetsQuerySchema,
  prepareOutreachEmailSchema,
  updateCompanyTargetSchema,
  type CompanyResearchInput,
  type CreateCompanyTargetInput,
  type ListCompanyTargetsQuery,
  type MapCompanyTargetsQuery,
  type PrepareOutreachEmailInput,
  type UpdateCompanyTargetInput,
} from './company-targets.schemas.js';

@ApiTags('company-targets')
@Controller('company-targets')
export class CompanyTargetsController {
  constructor(
    private readonly targets: CompanyTargetsService,
    private readonly outreach: CompanyOutreachService,
  ) {}

  @Get()
  @ZodApiQuery(listCompanyTargetsQuerySchema)
  async list(
    @Query(new ZodValidationPipe(listCompanyTargetsQuerySchema))
    query: ListCompanyTargetsQuery,
  ) {
    return this.targets.list(query);
  }

  // Declarado antes de `:id` para que "map" no se interprete como un id.
  @Get('map')
  @ZodApiQuery(mapCompanyTargetsQuerySchema)
  async map(
    @Query(new ZodValidationPipe(mapCompanyTargetsQuerySchema))
    query: MapCompanyTargetsQuery,
  ) {
    return this.targets.map(query);
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.targets.get(id);
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createCompanyTargetSchema) })
  async create(
    @Body(new ZodValidationPipe(createCompanyTargetSchema))
    body: CreateCompanyTargetInput,
    @Req() req: Request,
  ) {
    return this.targets.create(body, req.client ?? 'web');
  }

  @Patch(':id')
  @ApiBody({ schema: zodBodySchema(updateCompanyTargetSchema) })
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCompanyTargetSchema))
    body: UpdateCompanyTargetInput,
    @Req() req: Request,
  ) {
    return this.targets.update(id, body, req.client ?? 'web');
  }

  // Investigación de prospecto (S3): evidencia, contactos y puntuación.
  @Patch(':id/research')
  @ApiBody({ schema: zodBodySchema(companyResearchSchema) })
  async research(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(companyResearchSchema))
    body: CompanyResearchInput,
    @Req() req: Request,
  ) {
    return this.targets.research(id, body, req.client ?? 'web');
  }

  // S4 (D): prepara el correo a un prospecto (borrador COMPANY_TARGET y vista previa). No aprueba ni envía.
  @Post(':id/outreach-email')
  @ApiBody({ schema: zodBodySchema(prepareOutreachEmailSchema) })
  async prepareOutreachEmail(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(prepareOutreachEmailSchema))
    body: PrepareOutreachEmailInput,
    @Req() req: Request,
  ) {
    return this.outreach.prepareEmail(id, body, req.client ?? 'web');
  }
}
