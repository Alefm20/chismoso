import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { TasksService } from './tasks.service.js';
import type { BackgroundTaskStatus } from '../../generated/prisma/enums.js';
import { ProvisionalOwner } from '../auth/decorators.js';

@ApiTags('tasks')
@ProvisionalOwner()
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  async list(@Query('status') status?: BackgroundTaskStatus) {
    return this.tasks.list(status);
  }
}
