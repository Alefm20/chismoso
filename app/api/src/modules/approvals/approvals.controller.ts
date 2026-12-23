import { Body, Controller, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ApprovalsService } from './approvals.service.js';
import {
  createApprovalSchema,
  verifyApprovalResultSchema,
  verifyApprovalSchema,
  type CreateApprovalInput,
  type VerifyApprovalInput,
} from './approvals.schemas.js';

@ApiTags('approvals')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Post()
  @ApiBody({ schema: zodBodySchema(createApprovalSchema) })
  async create(
    @Body(new ZodValidationPipe(createApprovalSchema)) body: CreateApprovalInput,
    @Req() req: Request,
  ) {
    return this.approvals.create(body, req.client ?? 'web');
  }

  // Para el hook PreToolUse del plugin antes de enviar por Gmail MCP
  // (plugin y web). No aprueba nada: solo comprueba/consume una aprobación
  // que ya dio la persona (RULE-001/RULE-011).
  @Post('verify')
  @HttpCode(200)
  @ApiBody({ schema: zodBodySchema(verifyApprovalSchema) })
  @ApiOkResponse({ schema: zodBodySchema(verifyApprovalResultSchema) })
  async verify(
    @Body(new ZodValidationPipe(verifyApprovalSchema)) body: VerifyApprovalInput,
    @Req() req: Request,
  ) {
    return this.approvals.verify(body, req.client ?? 'web');
  }

  @Patch(':id/reject')
  async reject(@Param('id') id: string, @Req() req: Request) {
    return this.approvals.reject(id, req.client ?? 'web');
  }
}
