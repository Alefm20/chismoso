import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { fakeTenantDb, TENANT, WHO } from '../prisma/fake-tenant-db.js';
import { SystemSettingsService } from './system-settings.service.js';
import { DEFAULT_BUDGETS, DEFAULT_POLICIES, DEFAULT_SEND_LIMITS, updateSystemSettingsSchema } from './system-settings.schemas.js';

function fakes(row: Record<string, unknown> | null = null) {
  let current = row;
  const prisma = {
    systemSettings: {
      findUnique: vi.fn().mockImplementation(() => Promise.resolve(current)),
      upsert: vi.fn().mockImplementation(({ create, update }) => {
        current = current ? { ...current, ...update } : create;
        return Promise.resolve(current);
      }),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  const service = new SystemSettingsService(fakeTenantDb(prisma), audit as never);
  return { prisma, audit, service };
}

describe('SystemSettingsService', () => {
  it('sin fila devuelve el perfil equilibrado y los presupuestos por defecto', async () => {
    const { service } = fakes();
    const s = await service.get(TENANT);
    expect(s.autonomyPolicies).toEqual(DEFAULT_POLICIES);
    expect(s.budgets).toEqual(DEFAULT_BUDGETS);
    expect(s.killSwitch).toBe(false);
  });

  it('send siempre es EXTERNAL aunque la fila guardada diga otra cosa', async () => {
    const { service } = fakes({ autonomyPolicies: { send: 'AUTONOMOUS' }, budgets: {}, killSwitch: false });
    expect((await service.get(TENANT)).autonomyPolicies.send).toBe('EXTERNAL');
  });

  it('el esquema rechaza send distinto de EXTERNAL (RULE-001)', () => {
    expect(updateSystemSettingsSchema.safeParse({ autonomyPolicies: { send: 'AUTONOMOUS' } }).success).toBe(false);
    expect(updateSystemSettingsSchema.safeParse({ autonomyPolicies: { search: 'PREPARE' } }).success).toBe(true);
  });

  it('el servicio también rechaza send autónomo', async () => {
    const { service } = fakes();
    await expect(
      service.update(WHO, { autonomyPolicies: { send: 'AUTONOMOUS' as never } }, 'web'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('web actualiza políticas y presupuestos y queda auditado', async () => {
    const { service, audit } = fakes();
    const s = await service.update(WHO, { autonomyPolicies: { draft_outreach: 'AUTONOMOUS' }, budgets: { draftsPerDay: 3 } }, 'web');
    expect(s.autonomyPolicies.draft_outreach).toBe('AUTONOMOUS');
    expect(s.budgets.draftsPerDay).toBe(3);
    expect(s.budgets.claudeRunsPerDay).toBe(DEFAULT_BUDGETS.claudeRunsPerDay);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'system_settings.updated' }), expect.anything());
  });

  it('plugin no puede cambiar ajustes ni la parada: 403 y auditado (CA-5)', async () => {
    const { service, audit, prisma } = fakes();
    await expect(service.update(WHO, { budgets: { draftsPerDay: 99 } }, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.setKillSwitch(WHO, false, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.systemSettings.upsert).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'system_settings.update_denied', actorType: 'AGENT' }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'system_settings.kill_switch_denied' }));
  });

  it('check respeta la política y la parada de emergencia', async () => {
    const { service } = fakes();
    expect(await service.check(TENANT, 'search')).toEqual({ allowed: true, level: 'AUTONOMOUS' });
    expect(await service.check(TENANT, 'draft_outreach')).toEqual({ allowed: true, level: 'PREPARE' });
    await service.setKillSwitch(WHO, true, 'web');
    expect(await service.check(TENANT, 'search')).toEqual({ allowed: false, reason: 'kill_switch' });
  });

  it('activar la parada desde web queda auditado y repetirla no escribe de nuevo', async () => {
    const { service, audit, prisma } = fakes();
    await service.setKillSwitch(WHO, true, 'web');
    await service.setKillSwitch(WHO, true, 'web');
    expect(prisma.systemSettings.upsert).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'system_settings.kill_switch_on', actorType: 'PERSON' }), expect.anything());
  });

  it('REQ-098: el cambio guarda y audita empresa y persona', async () => {
    const { service, audit, prisma } = fakes();
    await service.setKillSwitch(WHO, true, 'web');
    expect(prisma.systemSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: TENANT }, update: expect.objectContaining({ updatedBy: WHO.userId }) }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining(WHO), expect.anything());
  });

  it('un PUT sin cambios no escribe ni audita', async () => {
    const { service, audit, prisma } = fakes();
    await service.update(WHO, {}, 'web');
    expect(prisma.systemSettings.upsert).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('valores corruptos guardados caen al defecto', async () => {
    const { service } = fakes({ autonomyPolicies: { search: 'WHATEVER', assess: 'PREPARE' }, budgets: { draftsPerDay: -5, searchesPerDay: 7 }, killSwitch: false });
    const s = await service.get(TENANT);
    expect(s.autonomyPolicies.search).toBe('AUTONOMOUS');
    expect(s.autonomyPolicies.assess).toBe('PREPARE');
    expect(s.budgets.draftsPerDay).toBe(DEFAULT_BUDGETS.draftsPerDay);
    expect(s.budgets.searchesPerDay).toBe(7);
  });

  it('sendLimits: sin fila devuelve 20/día, 3 días, línea de baja y zona America/Caracas (DEC-092/093)', async () => {
    const { service } = fakes();
    const s = await service.get(TENANT);
    expect(s.sendLimits).toEqual(DEFAULT_SEND_LIMITS);
    expect(s.sendLimits).toMatchObject({ perDay: 20, domainCooldownDays: 3, timezone: 'America/Caracas' });
    expect(s.sendLimits.unsubscribeLine.length).toBeGreaterThan(10);
  });

  it('sendLimits: web los edita parcialmente y queda auditado con antes y después (AC6)', async () => {
    const { service, audit } = fakes();
    const s = await service.update(WHO, { sendLimits: { perDay: 10 } }, 'web');
    expect(s.sendLimits.perDay).toBe(10);
    expect(s.sendLimits.domainCooldownDays).toBe(3);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'system_settings.updated',
        before: expect.objectContaining({ sendLimits: DEFAULT_SEND_LIMITS }),
        after: expect.objectContaining({ sendLimits: { ...DEFAULT_SEND_LIMITS, perDay: 10 } }),
      }),
      expect.anything(),
    );
  });

  it('sendLimits: el esquema valida rangos, texto y zona horaria', () => {
    const ok = (sendLimits: unknown) => updateSystemSettingsSchema.safeParse({ sendLimits }).success;
    expect(ok({ perDay: 0 })).toBe(false);
    expect(ok({ perDay: 1.5 })).toBe(false);
    expect(ok({ perDay: 5000 })).toBe(false);
    expect(ok({ domainCooldownDays: -1 })).toBe(false);
    expect(ok({ unsubscribeLine: '   ' })).toBe(false);
    expect(ok({ timezone: 'Mars/Olympus' })).toBe(false);
    expect(ok({ timezone: 'Europe/Madrid', perDay: 30, domainCooldownDays: 0 })).toBe(true);
  });

  it('sendLimits: un plugin no los cambia (403)', async () => {
    const { service, prisma } = fakes();
    await expect(service.update(WHO, { sendLimits: { perDay: 99 } }, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.systemSettings.upsert).not.toHaveBeenCalled();
  });

  it('sendLimits: valores corruptos guardados caen al defecto campo a campo', async () => {
    const { service } = fakes({
      autonomyPolicies: {},
      budgets: {},
      killSwitch: false,
      sendLimits: { perDay: -3, domainCooldownDays: 5, timezone: 'Nope/Zone' },
    });
    const s = await service.get(TENANT);
    expect(s.sendLimits.perDay).toBe(20);
    expect(s.sendLimits.domainCooldownDays).toBe(5);
    expect(s.sendLimits.timezone).toBe('America/Caracas');
  });
});

// AC14 (DEC-103): comprobación fresca de la parada antes de cada efecto.
describe('SystemSettingsService · parada de emergencia (AC14)', () => {
  const ACTOR = { type: 'AGENT', id: 'plugin' } as const;

  it('assertEffectsAllowed no hace nada con la parada apagada', async () => {
    const { service, audit } = fakes({ killSwitch: false });
    await expect(service.assertEffectsAllowed(WHO, 'company_target.create', ACTOR)).resolves.toBeUndefined();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('con la parada activa lanza 403 con reason kill_switch y lo audita', async () => {
    const { service, audit } = fakes({ killSwitch: true, killSwitchAt: new Date() });
    const err = await service.assertEffectsAllowed(WHO, 'company_target.create', ACTOR).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getResponse()).toMatchObject({ reason: 'kill_switch' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'kill_switch.blocked', after: expect.objectContaining({ effect: 'company_target.create' }) }));
  });

  it('lee fresco: si se levanta entre dos llamadas, la segunda pasa', async () => {
    const { service, prisma } = fakes({ killSwitch: true });
    await expect(service.assertEffectsAllowed(WHO, 'x', ACTOR)).rejects.toBeInstanceOf(ForbiddenException);
    prisma.systemSettings.findUnique.mockResolvedValue({ killSwitch: false });
    await expect(service.assertEffectsAllowed(WHO, 'x', ACTOR)).resolves.toBeUndefined();
  });

  it('pausedByKillSwitch: true con parada, y audita una sola vez por pausa y worker', async () => {
    const at = new Date('2026-11-28T10:00:00Z');
    const { service, audit, prisma } = fakes({ killSwitch: true, killSwitchAt: at });
    expect(await service.pausedByKillSwitch(TENANT, 'search-scheduler')).toBe(true);
    expect(await service.pausedByKillSwitch(TENANT, 'search-scheduler')).toBe(true);
    expect(await service.pausedByKillSwitch(TENANT, 'enrichment-worker')).toBe(true);
    const paused = audit.record.mock.calls.filter(([c]) => c.action === 'worker.paused_kill_switch');
    expect(paused).toHaveLength(2);
    prisma.systemSettings.findUnique.mockResolvedValue({ killSwitch: false });
    expect(await service.pausedByKillSwitch(TENANT, 'search-scheduler')).toBe(false);
  });
});
