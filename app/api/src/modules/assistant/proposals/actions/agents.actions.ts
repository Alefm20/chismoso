import { proposeAgentSchema, type ProposeAgentInput } from '../../../goals/goals.schemas.js';
import { GoalsService } from '../../../goals/goals.service.js';
import { AGENT_TYPES, DEFAULT_AGENT_BUDGET, DEFAULT_MIN_CHANGE_PCT, scheduleText } from '../../../goals/scheduled-agents.js';
import { summaryOf } from '../proposal-text.js';
import { needApi, type ProposalAction, type ProposalActions } from './proposal-action.js';

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

// El agente queda a nombre de quien confirma, que es quien lo crea: así nadie consigue que
// algo trabaje con permisos que no tiene quien lo aprobó.
const createScheduledAgent: ProposalAction<ProposeAgentInput> = {
  permission: 'ia.configurar',
  // Configurar la IA está vetado al asistente: pedirlo, no.
  proposeWith: 'ia.usar',
  schema: proposeAgentSchema,
  async prepare(input, ctx) {
    const type = AGENT_TYPES[input.kind];
    const budget = { ...DEFAULT_AGENT_BUDGET, ...input.budget };
    const same = await ctx.db.run(ctx.who.tenantId, (tx) => tx.agentGoal.count({ where: { kind: input.kind, status: 'ACTIVE' } }));
    return {
      summary: summaryOf(
        `Crear un agente programado: ${type.label}`,
        `Nombre, según el asistente: «${oneLine(input.title)}»`,
        `Trabaja: ${scheduleText(input.schedule ?? type.schedule)}`,
        input.kind === 'VIGILAR_PRECIOS' && `Destaca cambios del ${input.params?.minChangePct ?? DEFAULT_MIN_CHANGE_PCT} % o más`,
        `Presupuesto: ${budget.maxTurns} turnos por ejecución y ${budget.tokensPerDay} tokens al día`,
        input.description && `Instrucciones, según el asistente: «${oneLine(input.description)}»`,
        'Actúa con los permisos de quien confirme esta tarjeta y solo deja propuestas',
        same > 0 && `Ya hay ${same} de este tipo en marcha`,
      ),
      risk: 'write',
    };
  },
  async execute(input, ctx) {
    const goal = await needApi(ctx).service(GoalsService).create(ctx.who, input, 'web');
    return { goalId: goal.id };
  },
};

// Acciones de agentes programados que confirma la persona.
export const AGENTS_ACTIONS = {
  // propose_scheduled_agent
  create_scheduled_agent: createScheduledAgent,
} satisfies ProposalActions;
