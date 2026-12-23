import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { NotificationsService } from './notifications.service.js';
import { ProvisionalOwner } from '../../core/auth/decorators.js';

@ApiTags('notifications')
@ProvisionalOwner()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiQuery({ name: 'unread', required: false, type: Boolean })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async list(@Query('unread') unread?: string, @Query('limit') limit?: string) {
    return this.notifications.list({
      unreadOnly: unread === 'true',
      limit: limit ? Number(limit) || undefined : undefined,
    });
  }

  @Get('unread-count')
  async unreadCount() {
    return this.notifications.unreadCount();
  }

  @Post('read-all')
  async markAllRead(@Req() req: Request) {
    return this.notifications.markAllRead(req.client ?? 'web');
  }

  @Post(':id/read')
  async markRead(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.notifications.markRead(id, req.client ?? 'web');
  }
}
