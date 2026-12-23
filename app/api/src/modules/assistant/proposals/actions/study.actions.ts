import type { z } from 'zod';
import { requirePerson } from '../../../../core/context/identity.js';
import { ReportsService } from '../../../study/reports.service.js';
import { CreateReportSchema } from '../../../study/study.schemas.js';
import { summaryOf } from '../proposal-text.js';
import { needApi, type ProposalAction, type ProposalActions } from './proposal-action.js';

type Report = z.infer<typeof CreateReportSchema>;
const EXCERPT = 400;

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const excerpt = (body: string) => {
  const text = oneLine(body);
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT)}…` : text;
};
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const saveMarketReport: ProposalAction<Report> = {
  // No hay un permiso de escritura del estudio: quien lo ve lo propone, y confirma quien puede aprobar.
  permission: 'estudio.ver',
  schema: CreateReportSchema,
  async prepare(params, ctx) {
    const api = needApi(ctx);
    const { marketName } = await api.rehearse(() => api.service(ReportsService).create(ctx.who.tenantId, requirePerson(ctx.who), params));
    return {
      summary: summaryOf(
        `Guardar un informe de mercado: «${oneLine(params.title)}»`,
        `Mercado: ${marketName ?? 'todos'}`,
        `Periodo: del ${params.periodFrom} al ${params.periodTo}`,
        `${count(params.figures.length, 'cifra', 'cifras')} y ${count(params.sources.length, 'fuente', 'fuentes')}`,
        // El texto del informe es lo que se aprueba: quien no estuvo en el chat ve cómo empieza.
        `Texto del asistente: «${excerpt(params.body)}»`,
      ),
      risk: 'write',
    };
  },
  async execute(params, ctx) {
    const api = needApi(ctx);
    const { id } = await api.write('estudio.informe.crear', 'market_report', () => api.service(ReportsService).create(ctx.who.tenantId, requirePerson(ctx.who), params));
    return { reportId: id };
  },
};

// Acciones del estudio de mercado que confirma la persona.
export const STUDY_ACTIONS = {
  // Guarda un informe ya enseñado en el chat (save_market_report).
  save_market_report: saveMarketReport,
} satisfies ProposalActions;
