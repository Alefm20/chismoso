import { z } from 'zod';
import { conflict } from '../../../../core/errors/app-error.js';
import { assertApprovable, RecipeApprovalService } from '../../../collection/authoring/recipe-approval.service.js';
import { findStrategy, type StoredMetrics } from '../../../collection/authoring/strategy-view.js';
import { ChannelsService } from '../../../collection/channels.service.js';
import { CreateWebChannelSchema } from '../../../collection/collection.schemas.js';
import { APPROVED } from '../../../collection/strategies.service.js';
import { summaryOf } from '../proposal-text.js';
import { needApi, type ProposalAction, type ProposalActions } from './proposal-action.js';

const quote = (s: string, max = 80) => `«${(s.length > max ? `${s.slice(0, max - 1)}…` : s).replace(/[«»]/g, '"')}»`;
const hourText = (hour: number | null) => (hour === null ? 'No se lee sola: sin hora' : `Lectura diaria: a las ${hour}:00, hora de Cuba`);

const activateSchema = z.object({ strategyId: z.uuid(), dailyHour: z.number().int().min(0).max(23).optional() }).strict();
type ActivateParams = z.infer<typeof activateSchema>;
const preparedSchema = z.object({ testId: z.string(), replaces: z.number().nullable() });

const activateRecipe: ProposalAction<ActivateParams> = {
  permission: 'estrategias.aprobar',
  // El asistente nunca puede aprobar recetas; proponerlo, si la persona puede prepararlas.
  proposeWith: 'canales.gestionar',
  schema: activateSchema,
  async prepare({ strategyId, dailyHour }, ctx) {
    return ctx.db.run(ctx.who.tenantId, async (tx) => {
      const s = await findStrategy(tx, strategyId);
      assertApprovable(s);
      const [test] = s.tests;
      const metrics = test.metrics as unknown as StoredMetrics;
      const sample = test.sample as unknown as { title: string | null; price: string | null; currency: string | null; url: string | null }[];
      const failing = sample.filter((i) => !i.price || !i.currency || !i.url).length;
      const active = await tx.strategy.findFirst({ where: { channelId: s.channelId, ...APPROVED }, select: { version: true } });
      const channel = await tx.sourceChannel.findUniqueOrThrow({ where: { id: s.channelId }, select: { dailyHour: true } });
      return {
        summary: summaryOf(
          `Activar la receta versión ${s.version} de ${quote(s.channel.name)}`,
          `Sitio: ${s.channel.baseUrl}`,
          active ? `Sustituye a la versión ${active.version}` : 'Es su primera receta',
          `Prueba: ${metrics.found} productos, ${metrics.withPrice} con precio`,
          `Ejemplos leídos en la web: ${sample.filter((i) => i.title && i.price).slice(0, 3).map((i) => `${quote(i.title!, 60)} ${i.price} ${i.currency ?? ''}`.trim()).join(', ')}`,
          `En la muestra fallan ${failing} de ${sample.length} (sin precio, moneda o enlace)`,
          'Muestra completa: en Recogida de precios, ficha del canal',
          hourText(dailyHour ?? channel.dailyHour),
          s.channel.status === 'PAUSADO' && 'El canal está pausado y seguirá pausado',
        ),
        risk: 'write',
        prepared: { testId: test.id, replaces: active?.version ?? null },
      };
    });
  },
  async execute({ strategyId, dailyHour }, ctx, prepared) {
    const api = needApi(ctx);
    const shown = preparedSchema.parse(prepared);
    return api.write('estrategias.aprobar', 'strategy', async (tx) => {
      const s = await findStrategy(tx, strategyId);
      const active = await tx.strategy.findFirst({ where: { channelId: s.channelId, ...APPROVED }, select: { version: true } });
      if (s.tests[0]?.id !== shown.testId || (active?.version ?? null) !== shown.replaces) {
        throw conflict('PROPOSAL_STALE', 'La receta se volvió a probar o ya hay otra activa: pide la propuesta otra vez');
      }
      await api.service(RecipeApprovalService).approve(api.request(), strategyId, dailyHour);
      return { strategyId };
    });
  },
};

type ChannelParams = z.infer<typeof CreateWebChannelSchema>;
const createWebChannel: ProposalAction<ChannelParams> = {
  permission: 'canales.gestionar',
  schema: CreateWebChannelSchema,
  async prepare(params, ctx) {
    const api = needApi(ctx);
    // Se ensaya y se deshace: la tarjeta solo sale si se puede crear.
    const c = await api.rehearse(() => api.service(ChannelsService).create(api.request(), params));
    const competitor = params.competitorId
      ? await ctx.db.run(ctx.who.tenantId, (tx) => tx.competitor.findUniqueOrThrow({ where: { id: params.competitorId! }, select: { name: true } }))
      : null;
    return {
      summary: summaryOf(
        `Seguir los precios de ${quote(c.name)}`,
        `Sitio: ${c.baseUrl}`,
        params.type === 'COMPRAVENTA' ? 'Tipo: compraventa de particulares' : 'Tipo: tienda de la competencia',
        competitor && `Competencia: ${quote(competitor.name)}`,
        params.currency && `Moneda: ${params.currency}`,
        hourText(params.dailyHour),
        'No se lee nada hasta que se apruebe su receta',
      ),
      risk: 'write',
    };
  },
  async execute(params, ctx) {
    const api = needApi(ctx);
    const c = await api.write('canales.crear', 'source_channel', () => api.service(ChannelsService).create(api.request(), params));
    return { channelId: c.id };
  },
};

// Acciones de recetas de lectura de sitios que confirma la persona.
export const RECIPES_ACTIONS = {
  // Activa una receta probada (propose_recipe_activation).
  activate_recipe: activateRecipe,
  // Crea el canal de una web y su hora (propose_web_channel).
  create_web_channel: createWebChannel,
} satisfies ProposalActions;
