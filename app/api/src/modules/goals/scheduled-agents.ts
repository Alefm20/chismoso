// Agentes programados: qué tipos hay, qué permisos necesita quien los crea, cuándo toca
// y cuánto pueden gastar. Reglas puras, sin base de datos. CLIENT es el objetivo libre de
// siempre: sin horario, trabaja una vez por ventana de cuatro horas.
import { z } from 'zod';
import { PERMISSION_REGISTRY, type PermissionKey } from '../../core/auth/permission-registry.js';
import type { AgentGoalKind } from '../../generated/prisma/client.js';
import { dueNow, hourOf } from '../collection/channel-health.js';
import { DEFAULT_TZ, fromDay, toDay, todayIn } from '../fx/exchange-rate.service.js';

export const SCHEDULED_KINDS = ['VIGILAR_PRECIOS', 'INFORME_SEMANAL', 'REPARAR_CANALES'] as const;
export type ScheduledKind = (typeof SCHEDULED_KINDS)[number];

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
export const scheduleSchema = z
  .object({
    /** Hora de Cuba. */
    hour: z.number().int().min(0).max(23),
    /** 1 = lunes … 7 = domingo. */
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).transform((days) => [...new Set(days)].sort((a, b) => a - b)),
  })
  .strict();
export type Schedule = z.infer<typeof scheduleSchema>;

export const budgetSchema = z
  .object({
    /** Turnos de Claude en cada ejecución. */
    maxTurns: z.number().int().min(5).max(50),
    /** Con esto gastado hoy no empieza otra. Además manda el presupuesto de la empresa. */
    tokensPerDay: z.number().int().min(1000).max(2_000_000),
  })
  .strict();
export type AgentBudget = z.infer<typeof budgetSchema>;

export const paramsSchema = z.object({ minChangePct: z.number().min(0.1).max(100) }).strict();

export const AGENT_TYPES: Record<ScheduledKind, { label: string; needs: readonly PermissionKey[]; schedule: Schedule; maxTurns?: number }> = {
  VIGILAR_PRECIOS: { label: 'Vigilar precios', needs: ['ofertas.ver', 'competidores.ver'], schedule: { hour: 9, weekdays: EVERY_DAY } },
  INFORME_SEMANAL: { label: 'Informe semanal', needs: ['estudio.ver', 'ofertas.ver'], schedule: { hour: 8, weekdays: [1] } },
  REPARAR_CANALES: { label: 'Reparar canales', needs: ['canales.ver', 'canales.gestionar', 'estrategias.ver', 'ejecuciones.ver'], schedule: { hour: 10, weekdays: EVERY_DAY }, maxTurns: 35 },
};
const DEFAULT_AGENT_BUDGET: AgentBudget = { maxTurns: 15, tokensPerDay: 100_000 };
export const defaultBudget = (kind: ScheduledKind): AgentBudget => ({ ...DEFAULT_AGENT_BUDGET, maxTurns: AGENT_TYPES[kind].maxTurns ?? DEFAULT_AGENT_BUDGET.maxTurns });
export const DEFAULT_MIN_CHANGE_PCT = 5;

export const isScheduled = (kind: AgentGoalKind): kind is ScheduledKind => (SCHEDULED_KINDS as readonly string[]).includes(kind);

/** Lo que debe conservar quien lo creó para que siga trabajando en su nombre. */
export const needsOf = (kind: AgentGoalKind): readonly PermissionKey[] => ['ia.usar', ...(isScheduled(kind) ? (['ia.configurar', ...AGENT_TYPES[kind].needs] as const) : [])];

/** Por qué esa persona no puede tenerlo; null si puede. Sin permisos: ya no tiene acceso. */
export function whyNot(kind: AgentGoalKind, permissions: ReadonlySet<string> | null): string | null {
  if (!permissions) return 'quien lo creó ya no tiene acceso a la empresa';
  const missing = needsOf(kind).filter((p) => !permissions.has(p));
  if (missing.length === 0) return null;
  const names = missing.map((key) => `«${PERMISSION_REGISTRY.find((p) => p.key === key)!.description}»`);
  return `a quien lo creó le falta el permiso ${names.join(', ')}`;
}

/** Lo guardado en JSON se valida al leer: algo que no vale cae al valor por defecto. */
export function scheduleOf(goal: { kind: AgentGoalKind; schedule?: unknown }): Schedule | null {
  if (!isScheduled(goal.kind)) return null;
  return scheduleSchema.safeParse(goal.schedule).data ?? AGENT_TYPES[goal.kind].schedule;
}
export const budgetOf = (goal: { kind: AgentGoalKind; budget?: unknown }): AgentBudget | null =>
  isScheduled(goal.kind) ? (budgetSchema.safeParse(goal.budget).data ?? defaultBudget(goal.kind)) : null;
export const minChangeOf = (goal: { params?: unknown }) => paramsSchema.safeParse(goal.params).data?.minChangePct ?? DEFAULT_MIN_CHANGE_PCT;

const weekday = (day: string) => ((toDay(day).getUTCDay() + 6) % 7) + 1;
/** Como mucho una ejecución por día de Cuba. */
export const dayWindow = (now: Date) => todayIn(DEFAULT_TZ, now);
/** Pasada su hora toca durante el resto del día, por si el trabajador estaba parado. */
export const isDue = (s: Schedule, now: Date) => s.weekdays.includes(weekday(dayWindow(now))) && dueNow(s.hour, now);

/** `doneToday`: la de hoy ya se hizo o está en marcha. */
export function nextRun(s: Schedule, now: Date, doneToday: boolean): Date {
  if (!doneToday && isDue(s, now)) return now;
  const today = toDay(dayWindow(now)).getTime();
  for (let n = 0; n <= 7; n++) {
    const day = new Date(today + n * 86_400_000);
    if (!s.weekdays.includes(weekday(fromDay(day))) || (n === 0 && (doneToday || dueNow(s.hour, now)))) continue;
    // Cuba va cuatro o cinco horas por detrás de UTC según la época.
    const at = (offset: number) => new Date(day.getTime() + (s.hour + offset) * 3_600_000);
    return hourOf(at(4)) === s.hour ? at(4) : at(5);
  }
  throw new Error('un horario tiene al menos un día');
}

const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
export function scheduleText({ hour, weekdays }: Schedule): string {
  const days = weekdays.length === 7 ? 'todos los días' : weekdays.map((d) => DAYS[d - 1]).join(', ');
  return `${days} a las ${String(hour).padStart(2, '0')}:00 (hora de Cuba)`;
}
