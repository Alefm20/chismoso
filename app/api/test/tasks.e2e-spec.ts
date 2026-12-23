import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { principalTenantId } from './helpers/owner-session.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { TasksService } from '../src/core/tasks/tasks.service.js';

// Integración contra Postgres real (DEC-028): base de pruebas.
describe('TasksService (e2e)', () => {
  let app: INestApplication;
  let tasks: TasksService;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let tenantId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tasks = app.get(TasksService);
    prisma = await createOwnerPrisma();
    tenantId = await principalTenantId(prisma);
  });

  afterAll(async () => {
    await prisma.backgroundTask.deleteMany({ where: { type: 'test-task' } });
    await app.close();
    await prisma.$disconnect();
  });

  it('creates a task and walks it through its lifecycle', async () => {
    const created = await tasks.create(tenantId, {
      type: 'test-task',
      idempotencyKey: `test-task-${Date.now()}`,
      executor: 'SYSTEM',
    });
    expect(created.status).toBe('QUEUED');

    const running = await tasks.markStatus(tenantId, created.id, 'RUNNING');
    expect(running.status).toBe('RUNNING');
    expect(running.startedAt).not.toBeNull();

    const completed = await tasks.markStatus(tenantId, created.id, 'COMPLETED', {
      progress: 100,
    });
    expect(completed.status).toBe('COMPLETED');
    expect(completed.finishedAt).not.toBeNull();
  });

  it('rejects a duplicate idempotency key', async () => {
    const key = `test-task-dup-${Date.now()}`;
    await tasks.create(tenantId, { type: 'test-task', idempotencyKey: key, executor: 'SYSTEM' });
    await expect(
      tasks.create(tenantId, { type: 'test-task', idempotencyKey: key, executor: 'SYSTEM' }),
    ).rejects.toThrow();
  });

  it('lists tasks filtered by status', async () => {
    const list = await tasks.list({ tenantId, userId: null, permissions: new Set() }, 'QUEUED');
    expect(Array.isArray(list)).toBe(true);
    for (const t of list) expect(t.status).toBe('QUEUED');
  });
});
