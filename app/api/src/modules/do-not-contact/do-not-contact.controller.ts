import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { DoNotContactService } from './do-not-contact.service.js';
import { addDoNotContactSchema, type AddDoNotContactInput } from './do-not-contact.schemas.js';

@ApiTags('do-not-contact')
@Controller('do-not-contact')
export class DoNotContactController {
  constructor(private readonly service: DoNotContactService) {}

  @Get()
  async list() {
    return this.service.list();
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(addDoNotContactSchema) })
  async add(
    @Body(new ZodValidationPipe(addDoNotContactSchema)) body: AddDoNotContactInput,
    @Req() req: Request,
  ) {
    const client = req.client ?? 'web';
    return this.service.add(body, client === 'web' ? 'PERSON' : 'AGENT', client);
  }

  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.service.remove(id, req.client ?? 'web');
  }
}
