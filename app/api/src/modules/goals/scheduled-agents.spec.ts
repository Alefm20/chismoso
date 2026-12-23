import { createGoalSchema, proposeAgentSchema } from './goals.schemas.js';
import { isDue, nextRun, scheduleOf, scheduleText, whyNot } from './scheduled-agents.js';

// 2026-12-23 es miércoles. En invierno Cuba va cinco horas por detrás de UTC.
const at = (iso: string) => new Date(iso);
const daily = { hour: 9, weekdays: [1, 2, 3, 4, 5, 6, 7] };
const mondays = { hour: 8, weekdays: [1] };

describe('cuándo trabaja un agente programado', () => {
  it('desde su hora y durante el resto del día, en hora de Cuba', () => {
    expect(isDue(daily, at('2026-12-23T13:59:00Z'))).toBe(false);
    expect(isDue(daily, at('2026-12-23T14:00:00Z'))).toBe(true);
    // Ya es jueves en UTC y sigue siendo miércoles en Cuba.
    expect(isDue({ hour: 9, weekdays: [3] }, at('2026-12-24T03:00:00Z'))).toBe(true);
    expect(isDue(mondays, at('2026-12-23T20:00:00Z'))).toBe(false);
  });

  it('la siguiente: hoy, mañana o la semana que viene; y con el horario de verano', () => {
    expect(nextRun(daily, at('2026-12-23T10:00:00Z'), false)).toEqual(at('2026-12-23T14:00:00Z'));
    expect(nextRun(daily, at('2026-12-23T18:00:00Z'), true)).toEqual(at('2026-12-24T14:00:00Z'));
    expect(nextRun(mondays, at('2026-12-28T20:00:00Z'), true)).toEqual(at('2027-01-04T13:00:00Z'));
    expect(nextRun(daily, at('2026-07-01T05:00:00Z'), false)).toEqual(at('2026-07-01T13:00:00Z'));
  });

  it('un horario guardado que no vale cae al de su tipo; CLIENT no tiene', () => {
    expect(scheduleOf({ kind: 'INFORME_SEMANAL', schedule: { hour: 99 } })).toEqual(mondays);
    expect(scheduleOf({ kind: 'CLIENT', schedule: daily })).toBeNull();
    expect(scheduleText(mondays)).toBe('lunes a las 08:00 (hora de Cuba)');
  });
});

describe('quién puede tenerlo', () => {
  it('dice qué permiso falta, o que ya no tiene acceso', () => {
    expect(whyNot('CLIENT', new Set(['ia.usar']))).toBeNull();
    expect(whyNot('REPARAR_CANALES', new Set(['ia.usar', 'ia.configurar', 'canales.ver', 'canales.gestionar', 'ejecuciones.ver']))).toBe('a quien lo creó le falta el permiso «Ver estrategias de recogida»');
    expect(whyNot('CLIENT', null)).toMatch(/ya no tiene acceso/);
  });
});

describe('lo que se acepta', () => {
  const agent = { kind: 'VIGILAR_PRECIOS', title: 'Vigilar paneles' };
  it('horario, presupuesto y parámetros solo donde tocan', () => {
    expect(createGoalSchema.safeParse({ ...agent, schedule: { hour: 7, weekdays: [5, 1, 1] }, budget: { maxTurns: 10 }, params: { minChangePct: 3 } }).data?.schedule?.weekdays).toEqual([1, 5]);
    for (const bad of [
      { ...agent, targetCount: 3 }, { ...agent, schedule: { hour: 24, weekdays: [1] } }, { ...agent, schedule: { hour: 7, weekdays: [] } }, { ...agent, budget: { maxTurns: 500 } },
      { kind: 'CLIENT', title: 'Objetivo', schedule: daily }, { kind: 'INFORME_SEMANAL', title: 'Informe', params: { minChangePct: 3 } },
    ]) expect(createGoalSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it('el asistente no propone objetivos libres ni textos largos', () => {
    expect(proposeAgentSchema.safeParse(agent).success).toBe(true);
    expect(proposeAgentSchema.safeParse({ ...agent, kind: 'CLIENT' }).success).toBe(false);
    expect(proposeAgentSchema.safeParse({ ...agent, description: 'x'.repeat(501) }).success).toBe(false);
  });
});
