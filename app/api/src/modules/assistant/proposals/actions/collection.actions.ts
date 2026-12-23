import { z } from 'zod';
import { tenantOf } from '../../../../core/context/request-context.js';
import { ChannelsService } from '../../../collection/channels.service.js';
import { RunsService } from '../../../collection/runs.service.js';
import { summaryOf } from '../proposal-text.js';
import type { ProposalActions } from './proposal-action.js';
import { quote, sameAsShown } from './same-as-shown.js';

const startSchema = z.object({ channelId: z.uuid() }).strict();

// Acciones de recogida de precios que confirma la persona. Pausar un canal, cambiar su
// hora y cancelar una lectura se hace en la pantalla.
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
} satisfies ProposalActions;
