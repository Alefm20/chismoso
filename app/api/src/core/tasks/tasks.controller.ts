import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { TasksService } from './tasks.service.js';
import type { BackgroundTaskStatus } from '../../generated/prisma/enums.js';
import { RequirePermission } from '../auth/decorators.js';
import { viewerOf } from '../context/identity.js';
import { Ctx, type RequestCtx } from '../context/request-context.js';

@ApiTags('tasks')
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequirePermission('ejecuciones.ver')
  async list(@Ctx() ctx: RequestCtx, @Query('status') status?: BackgroundTaskStatus) {
    return this.tasks.list(viewerOf(ctx), status);
  }
}
