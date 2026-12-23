import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RequirePermission } from '../auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../common/zod-openapi.js';
import { AppZodPipe } from '../common/zod-validation.pipe.js';
import { Ctx, tenantOf, type RequestCtx } from '../context/request-context.js';
import { AuditService } from './audit.service.js';

const OriginSchema = z.enum(['WEB', 'ASISTENTE', 'SISTEMA']);

export const AuditQuerySchema = z.object({
  userId: z.uuid().optional(),
  action: z.string().max(100).optional(),
  entityType: z.string().max(100).optional(),
  origin: OriginSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const AuditEventSchema = z.object({
  id: z.string(),
  actorType: z.enum(['PERSON', 'AGENT', 'SYSTEM']),
  actorId: z.string().nullable(),
  userId: z.string().nullable(),
  origin: OriginSchema.nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  sessionId: z.string().nullable(),
  proposalId: z.string().nullable(),
  ip: z.string().nullable(),
  occurredAt: z.string(),
});
export const AuditPageSchema = z.object({
  items: z.array(AuditEventSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermission('auditoria.ver')
  @ZodApiQuery(AuditQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(AuditPageSchema) })
  async list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(AuditQuerySchema)) q: z.infer<typeof AuditQuerySchema>) {
    const page = await this.audit.list(tenantOf(ctx), q);
    return {
      ...page,
      items: page.items.map(({ tenantId: _tenant, occurredAt, ...e }) => ({ ...e, occurredAt: occurredAt.toISOString() })),
    };
  }
}
