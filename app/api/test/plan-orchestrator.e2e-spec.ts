import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditModule } from '../src/core/audit/audit.module.js';
import { NotificationsModule } from '../src/modules/notifications/notifications.module.js';
import { PrismaModule } from '../src/core/prisma/prisma.module.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { AgentRunsWorkerModule } from '../src/modules/agent-runs/agent-runs.module.js';
import { ClaudeRunner } from '../src/modules/agent-runs/claude-runner.js';
import { PlanOrchestrator } from '../src/modules/agent-runs/orchestrator/plan-orchestrator.service.js';

// Regresión: tick() reservaba pasos bajo `$queryRaw SELECT pg_advisory_xact_lock(...)`;
// en Postgres real la columna `void` no se deserializa, tick() lanzaba y ningún
// plan aprobado arrancaba nunca. El fake de Prisma de los tests unitarios lo ocultaba.
describe('PlanOrchestrator.tick (e2e, Postgres real)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let orch: PlanOrchestrator;
  // Claude simulado: el paso falla en el acto; aquí solo importa que se reserve y se lance.
  let seenAction: string | null | undefined;
  const claude = {
    enabled: true,
    skillInstalled: () => true,
    run: vi.fn(async (o: { onToolUse?: (name: string) => unknown }) => {
      // La acción en curso se escribe en la BD mientras el subagente trabaja.
      o.onToolUse?.('WebSearch');
      // Con el equipo ocupado tarda más de 100 ms: se espera a verla, con tope.
      for (let i = 0; i < 50 && !seenAction; i++) {
        await new Promise((r) => setTimeout(r, 100));
        seenAction = (await prisma.agentPlanStep.findFirst({ where: { status: 'RUNNING' } }))?.currentAction;
      }
      throw new Error('claude simulado');
    }),
  };

  async function cleanup() {
    await prisma.agentPlanStep.deleteMany();
    await prisma.agentPlan.deleteMany();
    await prisma.systemSettings.deleteMany();
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, AuditModule, NotificationsModule, AgentRunsWorkerModule],
    })
      .overrideProvider(ClaudeRunner)
      .useValue(claude)
      .compile();
    prisma = await createOwnerPrisma();
    orch = moduleRef.get(PlanOrchestrator);
    await cleanup();
  });

  afterAll(async () => {
    await orch.idle();
    await cleanup();
    await moduleRef.close();
    await prisma.$disconnect();
  });

  it('un plan aprobado arranca su primer paso: tick() no lanza y reserva el paso', async () => {
    const plan = await prisma.agentPlan.create({
      data: {
        title: 'Plan e2e',
        skill: 'mercado',
        scope: 'agent',
        origin: 'USER_REQUEST',
        questions: [],
        contemplates: ['prueba'],
        limits: {},
        budget: { maxClaudeCalls: 2, maxTurnsPerStep: 3, maxMinutes: 5 },
        hash: 'h',
        status: 'APPROVED',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
        steps: {
          create: [{ order: 1, wave: 1, subagentType: 'investigador-web', title: 'Paso e2e', instructions: 'nada', tools: [], skills: [], dependsOn: [] }],
        },
      },
    });

    await expect(orch.tick()).resolves.toBeUndefined();
    await orch.idle();

    const after = await prisma.agentPlan.findUniqueOrThrow({ where: { id: plan.id }, include: { steps: true } });
    expect(after.startedAt).not.toBeNull();
    expect(after.claudeCalls).toBeGreaterThanOrEqual(1); // al menos el paso (el coordinador de ola puede sumar otra)
    expect(after.steps[0].startedAt).not.toBeNull();
    expect(claude.run).toHaveBeenCalled();
    expect(seenAction).toBe('WebSearch');
    expect(after.steps[0].currentAction).toBeNull();
  });
});
