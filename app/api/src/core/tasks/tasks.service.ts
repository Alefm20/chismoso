import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  BackgroundTaskExecutor,
  BackgroundTaskStatus,
} from '../../generated/prisma/enums.js';

export interface CreateBackgroundTaskInput {
  type: string;
  idempotencyKey: string;
  executor: BackgroundTaskExecutor;
  maxAttempts?: number;
}

// ENT-022: seguimiento a nivel de dominio de las tareas encoladas en
// pg-boss (JobsService), para que "Centro del agente" tenga algo que leer.
@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateBackgroundTaskInput) {
    return this.prisma.backgroundTask.create({ data: input });
  }

  async markStatus(
    id: string,
    status: BackgroundTaskStatus,
    patch: { progress?: number; error?: string } = {},
  ) {
    return this.prisma.backgroundTask.update({
      where: { id },
      data: {
        status,
        ...patch,
        startedAt: status === 'RUNNING' ? new Date() : undefined,
        finishedAt:
          status === 'COMPLETED' || status === 'FAILED' || status === 'CANCELLED'
            ? new Date()
            : undefined,
      },
    });
  }

  async incrementAttempts(id: string) {
    return this.prisma.backgroundTask.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
  }

  async list(status?: BackgroundTaskStatus) {
    return this.prisma.backgroundTask.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: 'desc' },
    });
  }
}
