import { z } from 'zod';
import { conflict } from '../../../../core/errors/app-error.js';
import { tenantOf } from '../../../../core/context/request-context.js';
import { ChannelsService } from '../../../collection/channels.service.js';
import { RunsService } from '../../../collection/runs.service.js';
import { summaryOf } from '../proposal-text.js';
import type { ProposalApi } from '../proposal-api.js';
import type { ProposalActions } from './proposal-action.js';
import { archiving, type Done, quote, sameAsShown } from './same-as-shown.js';

const startSchema = z.object({ channelId: z.uuid() }).strict();

type Channel = Awaited<ReturnType<ChannelsService['get']>>;
const STATUS: Record<string, string> = { BORRADOR: 'sin terminar de configurar', ACTIVO: 'en marcha', PAUSADO: 'en pausa', CON_ERROR: 'en marcha, con errores' };
const status = (c: Channel) => STATUS[c.status] ?? c.status;
const hour = (c: Channel) => (c.dailyHour === null ? 'no se lee sola' : `${c.dailyHour}:00`);
/** Los que se anotan a mano o vienen de un Excel no se leen. */
const isRead = (c: Channel) => c.type === 'COMPETIDOR' || c.type === 'COMPRAVENTA';

const archiveSchema = z.object({ channelId: z.uuid(), action: archiving }).strict();

const archiveNow = async (api: ProposalApi, { channelId, action }: z.infer<typeof archiveSchema>): Promise<Done> => {
  const archive = action === 'archivar';
  const [ctx, channels] = [api.request(), api.service(ChannelsService)];
  return api.write(archive ? 'canales.archivar' : 'canales.editar', 'source_channel', async () => {
    const before = await channels.get(ctx, channelId);
    if (archive === (before.archivedAt !== null)) throw conflict('CHANNEL_SAME', archive ? 'El canal ya está archivado' : 'El canal no está archivado: no hay nada que recuperar');
    if (archive) await channels.archive(ctx, channelId);
    else await channels.update(ctx, channelId, { archived: false });
    // Se lee después: el servicio ya lo tiene bloqueado, así que es lo que queda.
    const c = await channels.get(ctx, channelId);
    const offers = `Tiene ${c.offerCount} ${c.offerCount === 1 ? 'oferta' : 'ofertas'}`;
    return {
      result: { channelId },
      summary: archive
        ? summaryOf(
            `Archivar el canal ${quote(c.name)}`, c.baseUrl && `Web: ${c.baseUrl}`, `${offers}: no se archivan ni pierden su historial`,
            isRead(c) && `Estado: ${status(c)}`, isRead(c) && 'Deja de leerse; si se está leyendo, la lectura se cancela', 'No se borra: se puede recuperar',
          )
        : summaryOf(
            `Recuperar el canal ${quote(c.name)}`, c.baseUrl && `Web: ${c.baseUrl}`, offers,
            isRead(c) && `Estado: ${status(c)}`, isRead(c) && `Hora diaria: ${hour(c)}`,
          ),
    };
  });
};

const updateSchema = z
  .object({ channelId: z.uuid(), status: z.enum(['ACTIVO', 'PAUSADO']).optional(), dailyHour: z.number().int().min(0).max(23).nullable().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, 'indica al menos un cambio');

const updateNow = (api: ProposalApi, { channelId, ...changes }: z.infer<typeof updateSchema>): Promise<Done> =>
  api.write('canales.editar', 'source_channel', async (tx) => {
    const [ctx, channels] = [api.request(), api.service(ChannelsService)];
    await tx.$queryRaw`SELECT id FROM source_channel WHERE id = ${channelId}::uuid FOR UPDATE`;
    const before = await channels.get(ctx, channelId);
    const after = await channels.update(ctx, channelId, changes);
    const lines = [
      status(before) !== status(after) && `Estado: ${status(before)} → ${status(after)}`,
      before.dailyHour !== after.dailyHour && `Hora diaria: ${hour(before)} → ${hour(after)}`,
    ].filter((l) => l !== false);
    if (lines.length === 0) throw conflict('CHANNEL_SAME', 'El canal ya está así: no hay nada que cambiar');
    return {
      result: { channelId },
      summary: summaryOf(`Cambiar el canal ${quote(before.name)}`, ...lines, after.status === 'PAUSADO' && before.status !== 'PAUSADO' && 'Deja de leerse; si se está leyendo, la lectura se detiene'),
    };
  });

// Acciones de recogida de precios que confirma la persona. Cancelar una lectura se hace en
// la pantalla. Las que llegaron después se llaman como su tool.
export const COLLECTION_ACTIONS = {
  // Pide una lectura de un canal (trigger_collection). RunsService exige receta aprobada y
  // activa, una sola lectura por canal a la vez y que el sitio no haya bloqueado hoy.
  start_collection: sameAsShown({ permission: 'ejecuciones.lanzar', effects: true, schema: startSchema }, (api, { channelId }) =>
    api.write('ejecuciones.lanzar', 'scrape_run', async () => {
      const ctx = api.request();
      const run = await api.service(RunsService).request({ tenantId: tenantOf(ctx), userId: ctx.userId }, channelId);
      const channel = await api.service(ChannelsService).get(ctx, channelId);
      return {
        result: { runId: run.id },
        summary: summaryOf(`Leer ahora el canal ${quote(channel.name)}`, channel.baseUrl && `Web: ${channel.baseUrl}`, `Receta aprobada: versión ${channel.recipeVersion}`, 'Empieza en un minuto, más o menos'),
      };
    }),
  ),
  propose_archive_channel: sameAsShown({ permission: 'canales.gestionar', schema: archiveSchema }, archiveNow),
  // Sin `effects`: con la parada de emergencia puesta también se tiene que poder pausar.
  propose_channel_update: sameAsShown({ permission: 'canales.gestionar', schema: updateSchema }, updateNow),
} satisfies ProposalActions;
