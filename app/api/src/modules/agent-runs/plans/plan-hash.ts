import { createHash } from 'node:crypto';

export interface PlanHashStep {
  order: number;
  title: string;
  wave: number;
  subagentType: string;
  instructions: string;
  tools: string[];
  skills: string[];
  dependsOn: number[];
}

export interface PlanHashInput {
  title: string;
  skill: string;
  scope: string;
  contemplates: string[];
  limits: unknown;
  budget: unknown;
  steps: PlanHashStep[];
}

// JSON con claves ordenadas: el mismo contenido da siempre el mismo hash.
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

// Hash de lo que la persona aprueba; se revalida antes de ejecutar.
// Quedan fuera origin, expiresAt y questions: son metadatos de cómo nació el
// plan, no lo que se autoriza ejecutar. Los pasos se ordenan por `order`.
export function planHash(plan: PlanHashInput): string {
  const { title, skill, scope, contemplates, limits, budget, steps } = plan;
  return createHash('sha256')
    .update(
      stable({
        title,
        skill,
        scope,
        contemplates,
        limits,
        budget,
        steps: [...steps]
          .sort((x, y) => x.order - y.order)
          .map((s) => ({
            order: s.order,
            title: s.title,
            wave: s.wave,
            subagentType: s.subagentType,
            instructions: s.instructions,
            tools: s.tools,
            skills: s.skills,
            dependsOn: s.dependsOn,
          })),
      }),
    )
    .digest('hex');
}
