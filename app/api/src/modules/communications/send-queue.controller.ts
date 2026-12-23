import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { BadRequestException } from '@nestjs/common';
import { SendQueueService } from './send-queue.service.js';

const STATUSES = ['QUEUED', 'SENT', 'CANCELLED', 'UNKNOWN_OUTCOME', 'ALL'] as const;

// B1-S3: la web (S6) lista la cola de envíos diferidos y cancela un encolado.
@ApiTags('communications')
@Controller('communications/queue')
export class SendQueueController {
  constructor(private readonly queue: SendQueueService) {}

  @Get()
  @ApiQuery({ name: 'status', required: false, enum: STATUSES })
  async list(@Query('status') status?: string) {
    if (status && !(STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException(`status must be one of ${STATUSES.join(', ')}`);
    }
    return this.queue.list((status as (typeof STATUSES)[number] | undefined) ?? 'QUEUED');
  }

  @Post(':id/cancel')
  async cancel(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.queue.cancelByPerson(id, req.client ?? 'web');
  }
}
