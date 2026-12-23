import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { CompaniesService } from './companies.service.js';
import {
  createCompanySchema,
  createContactChannelSchema,
  updateCompanySchema,
  type CreateCompanyInput,
  type CreateContactChannelInput,
  type UpdateCompanyInput,
} from './companies.schemas.js';

@ApiTags('companies')
@Controller('companies')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Get()
  async list() {
    return this.companies.list();
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createCompanySchema) })
  async findOrCreate(
    @Body(new ZodValidationPipe(createCompanySchema)) body: CreateCompanyInput,
    @Req() req: Request,
  ) {
    return this.companies.findOrCreate(body, req.client ?? 'web');
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.companies.get(id);
  }

  @Patch(':id')
  @ApiBody({ schema: zodBodySchema(updateCompanySchema) })
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCompanySchema)) body: UpdateCompanyInput,
    @Req() req: Request,
  ) {
    return this.companies.update(id, body, req.client ?? 'web');
  }

  @Get(':id/contacts')
  async listContacts(@Param('id') id: string) {
    return this.companies.listContacts(id);
  }

  @Post(':id/contacts')
  @ApiBody({ schema: zodBodySchema(createContactChannelSchema) })
  async addContact(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createContactChannelSchema)) body: CreateContactChannelInput,
    @Req() req: Request,
  ) {
    return this.companies.addContact(id, body, req.client ?? 'web');
  }
}
