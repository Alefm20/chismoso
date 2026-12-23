import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { TenantTx } from '../prisma/prisma.service.js';
import { TenantDb } from '../prisma/tenant-db.js';
import type { Who } from '../context/identity.js';
import { AuditService } from '../audit/audit.service.js';
import type { ClientName } from '../auth/client-key.guard.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  ACTION_TYPES,
  AUTONOMY_LEVELS,
  budgetsSchema,
  DEFAULT_BUDGETS,
  DEFAULT_POLICIES,
  DEFAULT_SEND_LIMITS,
  sendLimitsSchema,
  type ActionType,
  type AutonomyLevel,
  type AutonomyPolicies,
  type Budgets,
  type SendLimits,
  type UpdateSystemSettingsInput,
} from './system-settings.schemas.js';

// Una fila por empresa. En la auditoría la entidad se sigue llamando así: la empresa
// ya la dice el evento.
const SINGLETON = 'singleton';

export interface SystemSettingsView {
  autonomyPolicies: AutonomyPolicies;
  budgets: Budgets;
  sendLimits: SendLimits;
  killSwitch: boolean;
  killSwitchAt: Date | null;
  updatedAt: Date | null;
}

export type AutonomyDecision =
  | { allowed: true; level: AutonomyLevel }
  | { allowed: false; reason: 'kill_switch' };

@Injectable()
export class SystemSettingsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async get(tenantId: string): Promise<SystemSettingsView> {
    return this.db.run(tenantId, (tx) => this.read(tx, tenantId));
  }

  private async read(tx: TenantTx, tenantId: string): Promise<SystemSettingsView> {
    const row = await tx.systemSettings.findUnique({ where: { tenantId } });
    return {
      // Se mezcla con los valores por defecto: un tipo de acción nuevo
      // recibe su política por defecto sin migrar datos.
      autonomyPolicies: {
        ...DEFAULT_POLICIES,
        ...validPolicies(row?.autonomyPolicies),
        send: 'EXTERNAL',
      },
      budgets: { ...DEFAULT_BUDGETS, ...validBudgets(row?.budgets) },
      sendLimits: { ...DEFAULT_SEND_LIMITS, ...validSendLimits(row?.sendLimits) },
      killSwitch: row?.killSwitch ?? false,
      killSwitchAt: row?.killSwitchAt ?? null,
      updatedAt: row?.updatedAt ?? null,
    };
  }

  async update(who: Who, input: UpdateSystemSettingsInput, client: ClientName) {
    await this.assertWeb(who, client, 'system_settings.update_denied');
    if (input.autonomyPolicies?.send && input.autonomyPolicies.send !== 'EXTERNAL') {
      throw new BadRequestException('send must stay EXTERNAL (RULE-001)');
    }
    return this.db.run(who.tenantId, async (tx) => {
      const before = await this.read(tx, who.tenantId);
      const autonomyPolicies = { ...before.autonomyPolicies, ...input.autonomyPolicies, send: 'EXTERNAL' };
      const budgets = { ...before.budgets, ...input.budgets };
      const sendLimits = { ...before.sendLimits, ...input.sendLimits };
      // Un PUT que no cambia nada no escribe ni deja traza vacía.
      if (
        JSON.stringify(autonomyPolicies) === JSON.stringify(before.autonomyPolicies) &&
        JSON.stringify(budgets) === JSON.stringify(before.budgets) &&
        JSON.stringify(sendLimits) === JSON.stringify(before.sendLimits)
      ) {
        return before;
      }
      const data = {
        autonomyPolicies: autonomyPolicies as Prisma.InputJsonValue,
        budgets: budgets as Prisma.InputJsonValue,
        sendLimits: sendLimits as Prisma.InputJsonValue,
        updatedBy: who.userId,
      };
      await tx.systemSettings.upsert({ where: { tenantId: who.tenantId }, create: data, update: data });
      await this.audit.record({
        ...who,
        actorType: 'PERSON',
        actorId: who.userId ?? client,
        action: 'system_settings.updated',
        entityType: 'SystemSettings',
        entityId: SINGLETON,
        before: { autonomyPolicies: before.autonomyPolicies, budgets: before.budgets, sendLimits: before.sendLimits },
        after: { autonomyPolicies, budgets, sendLimits },
      }, tx);
      return this.read(tx, who.tenantId);
    });
  }

  // REQ-059. Parada de emergencia: solo la persona la activa o la quita.
  async setKillSwitch(who: Who, enabled: boolean, client: ClientName) {
    await this.assertWeb(who, client, 'system_settings.kill_switch_denied');
    return this.db.run(who.tenantId, async (tx) => {
      const before = await this.read(tx, who.tenantId);
      if (before.killSwitch === enabled) return before;
      const change = { killSwitch: enabled, killSwitchAt: enabled ? new Date() : null, updatedBy: who.userId };
      await tx.systemSettings.upsert({
        where: { tenantId: who.tenantId },
        create: {
          autonomyPolicies: before.autonomyPolicies as Prisma.InputJsonValue,
          budgets: before.budgets as Prisma.InputJsonValue,
          ...change,
        },
        update: change,
      });
      await this.audit.record({
        ...who,
        actorType: 'PERSON',
        actorId: who.userId ?? client,
        action: enabled ? 'system_settings.kill_switch_on' : 'system_settings.kill_switch_off',
        entityType: 'SystemSettings',
        entityId: SINGLETON,
        before: { killSwitch: before.killSwitch },
        after: { killSwitch: enabled },
      }, tx);
      return this.read(tx, who.tenantId);
    });
  }

  // Qué puede hacer el agente con un tipo de acción ahora mismo. Solo mira la
  // política y la parada; los presupuestos diarios los comprueba el worker
  // autónomo (slice 5), que es quien cuenta el consumo.
  async check(tenantId: string, action: ActionType): Promise<AutonomyDecision> {
    const settings = await this.get(tenantId);
    if (settings.killSwitch) return { allowed: false, reason: 'kill_switch' };
    return { allowed: true, level: settings.autonomyPolicies[action] };
  }

  // AC14 (DEC-103). Antes de cada efecto de una herramienta del agente/chat:
  // lectura FRESCA de la parada (nunca una copia en memoria). Con ella activa
  // no se escribe nada: 403 con reason kill_switch y queda auditado.
  async assertEffectsAllowed(who: Who, effect: string, actor: { type: 'AGENT' | 'PERSON' | 'SYSTEM'; id: string }) {
    const settings = await this.get(who.tenantId);
    if (!settings.killSwitch) return;
    await this.audit.record({
      ...who,
      actorType: actor.type,
      actorId: actor.id,
      action: 'kill_switch.blocked',
      entityType: 'SystemSettings',
      entityId: SINGLETON,
      after: { effect },
    });
    throw new ForbiddenException({ statusCode: 403, reason: 'kill_switch', message: 'the emergency stop is active: nothing runs until the person lifts it' });
  }

  // AC14. Los workers (scheduler, descubrimiento, enriquecimiento) preguntan
  // antes de cada unidad de trabajo. Con parada: no hacen nada, dejan la tarea
  // intacta (ni fallo ni intento) y se audita una vez por pausa y worker.
  private readonly pauseAudited = new Map<string, number>();

  async pausedByKillSwitch(tenantId: string, worker: string): Promise<boolean> {
    const settings = await this.get(tenantId);
    const key = `${tenantId}:${worker}`;
    if (!settings.killSwitch) {
      this.pauseAudited.delete(key);
      return false;
    }
    const stamp = settings.killSwitchAt?.getTime() ?? 0;
    if (this.pauseAudited.get(key) !== stamp) {
      this.pauseAudited.set(key, stamp);
      await this.audit.record({
        tenantId,
        actorType: 'SYSTEM',
        actorId: worker,
        action: 'worker.paused_kill_switch',
        entityType: 'SystemSettings',
        entityId: SINGLETON,
        after: { worker, reason: 'kill_switch' },
      });
    }
    return true;
  }

  // CA-5: el intento del plugin queda auditado antes del 403.
  private async assertWeb(who: Who, client: ClientName, action: string) {
    if (client === 'web') return;
    await this.audit.record({
      ...who,
      actorType: 'AGENT',
      actorId: client,
      action,
      entityType: 'SystemSettings',
      entityId: SINGLETON,
    });
    throw new ForbiddenException('only the person changes system settings');
  }
}

// Lo guardado en JSON se filtra al leer: un valor corrupto cae al defecto.
function validPolicies(raw: unknown): Partial<AutonomyPolicies> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Partial<AutonomyPolicies> = {};
  for (const action of ACTION_TYPES) {
    const level = (raw as Record<string, unknown>)[action];
    if (AUTONOMY_LEVELS.includes(level as AutonomyLevel)) out[action] = level as AutonomyLevel;
  }
  return out;
}

function validBudgets(raw: unknown): Partial<Budgets> {
  const parsed = budgetsSchema.partial().safeParse(raw ?? {});
  if (parsed.success) return parsed.data;
  // Se conservan los campos válidos uno a uno.
  const out: Partial<Budgets> = {};
  for (const key of Object.keys(budgetsSchema.shape) as (keyof Budgets)[]) {
    const one = budgetsSchema.shape[key].safeParse((raw as Record<string, unknown>)[key]);
    if (one.success) out[key] = one.data;
  }
  return out;
}

function validSendLimits(raw: unknown): Partial<SendLimits> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Partial<SendLimits> = {};
  for (const key of Object.keys(sendLimitsSchema.shape) as (keyof SendLimits)[]) {
    const one = sendLimitsSchema.shape[key].safeParse((raw as Record<string, unknown>)[key]);
    if (one.success) (out as Record<string, unknown>)[key] = one.data;
  }
  return out;
}
