import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AgentRunsService } from '../../modules/agent-runs/agent-runs.service.js';
import { PlanOrchestrator } from '../../modules/agent-runs/orchestrator/plan-orchestrator.service.js';
import { ProposalsService } from '../../modules/assistant/proposals/proposals.service.js';
import { NotificationsService } from '../../modules/notifications/notifications.service.js';
import { AuditService } from '../audit/audit.service.js';
import { SystemSettingsService } from './system-settings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

// AC14 fail-closed: la parada de emergencia no puede quedar desactivada en silencio
// por un proveedor ausente. Si falta SystemSettingsService, Nest no arranca.
const GUARDED = [ProposalsService, AgentRunsService, PlanOrchestrator];

describe('SystemSettingsService es dependencia obligatoria (fail-closed)', () => {
  it.each(GUARDED.map((c) => [c.name, c] as const))('%s: no es @Optional', (_name, cls) => {
    const types = Reflect.getMetadata('design:paramtypes', cls) as unknown[];
    const optional = (Reflect.getMetadata('optional:paramtypes', cls) ?? []) as number[];
    const index = types.indexOf(SystemSettingsService);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(optional).not.toContain(index);
  });

  it('sin proveedor de SystemSettingsService el módulo no compila', async () => {
    const provide = [PrismaService, AuditService, NotificationsService].map((c) => ({ provide: c, useValue: {} }));
    await expect(Test.createTestingModule({ providers: [AgentRunsService, ...provide] }).compile()).rejects.toThrow(/SystemSettingsService/);
  });
});
