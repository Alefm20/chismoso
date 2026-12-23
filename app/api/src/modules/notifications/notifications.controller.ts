import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { NotificationsService } from './notifications.service.js';
import { SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { RequirePermission } from '../../core/auth/decorators.js';
import { viewerOf } from '../../core/context/identity.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermission('avisos.ver')
  @ApiQuery({ name: 'unread', required: false, type: Boolean })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async list(@Ctx() ctx: RequestCtx, @Query('unread') unread?: string, @Query('limit') limit?: string) {
    return this.notifications.list(viewerOf(ctx), {
      unreadOnly: unread === 'true',
      limit: limit ? Number(limit) || undefined : undefined,
    });
  }

  @Get('unread-count')
  @RequirePermission('avisos.ver')
  async unreadCount(@Ctx() ctx: RequestCtx) {
    return this.notifications.unreadCount(viewerOf(ctx));
  }

  @Post('read-all')
  @RequirePermission('avisos.ver')
  @SkipAuditTx()
  async markAllRead(@Ctx() ctx: RequestCtx, @Req() req: Request) {
    return this.notifications.markAllRead(viewerOf(ctx), req.client ?? 'web');
  }

  @Post(':id/read')
  @RequirePermission('avisos.ver')
  @SkipAuditTx()
  async markRead(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.notifications.markRead(viewerOf(ctx), id, req.client ?? 'web');
  }
}
