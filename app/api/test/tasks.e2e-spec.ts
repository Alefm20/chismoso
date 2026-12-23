import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { TasksService } from '../src/core/tasks/tasks.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('TasksService (e2e)', () => {
  let app: INestApplication;
  let tasks: TasksService;
  let prisma: PrismaService;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tasks = app.get(TasksService);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.backgroundTask.deleteMany({ where: { type: 'test-task' } });
    await app.close();
  });

  it('creates a task and walks it through its lifecycle', async () => {
    const created = await tasks.create({
      type: 'test-task',
      idempotencyKey: `test-task-${Date.now()}`,
      executor: 'SYSTEM',
    });
    expect(created.status).toBe('QUEUED');

    const running = await tasks.markStatus(created.id, 'RUNNING');
    expect(running.status).toBe('RUNNING');
    expect(running.startedAt).not.toBeNull();

    const completed = await tasks.markStatus(created.id, 'COMPLETED', {
      progress: 100,
    });
    expect(completed.status).toBe('COMPLETED');
    expect(completed.finishedAt).not.toBeNull();
  });

  it('rejects a duplicate idempotency key', async () => {
    const key = `test-task-dup-${Date.now()}`;
    await tasks.create({ type: 'test-task', idempotencyKey: key, executor: 'SYSTEM' });
    await expect(
      tasks.create({ type: 'test-task', idempotencyKey: key, executor: 'SYSTEM' }),
    ).rejects.toThrow();
  });

  it('lists tasks filtered by status', async () => {
    const list = await tasks.list('QUEUED');
    expect(Array.isArray(list)).toBe(true);
    for (const t of list) expect(t.status).toBe('QUEUED');
  });
});
