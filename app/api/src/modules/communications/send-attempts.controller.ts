import { Body, Controller, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { SendExecutor } from './send-executor.js';

const resolveAttemptSchema = z.object({ outcome: z.enum(['SENT', 'NOT_SENT']) });
type ResolveAttemptInput = z.infer<typeof resolveAttemptSchema>;

// B1-S3: la persona decide qué pasó con un envío de resultado desconocido
// (comprobó en Gmail). Sirve tanto para filas de la cola como para el 502 de send().
@ApiTags('communications')
@Controller('communications/attempts')
export class SendAttemptsController {
  constructor(private readonly executor: SendExecutor) {}

  @Post(':id/resolve')
  @ApiBody({ schema: zodBodySchema(resolveAttemptSchema) })
  async resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(resolveAttemptSchema)) body: ResolveAttemptInput,
    @Req() req: Request,
  ) {
    return this.executor.resolveAttempt(id, body.outcome, req.client ?? 'web');
  }
}
