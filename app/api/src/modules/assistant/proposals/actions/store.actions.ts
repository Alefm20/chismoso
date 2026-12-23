import { z } from 'zod';
import { tenantOf } from '../../../../core/context/request-context.js';
import { StoreSyncService } from '../../../store/store-sync.service.js';
import type { ProposalActions } from './proposal-action.js';
import { sameAsShown } from './same-as-shown.js';

// Acciones de la tienda TioDomin que confirma la persona. Solo se lee: unir y separar
// productos se hace en la pantalla.
export const STORE_ACTIONS = {
  // Pide una lectura de la tienda (trigger_store_sync).
  start_store_sync: sameAsShown({ permission: 'tienda.configurar', proposeWith: 'tienda.ver', effects: true, schema: z.object({}).strict() }, (api) =>
    api.write('tienda.leer', 'store_sync_run', async () => {
      const ctx = api.request();
      const run = await api.service(StoreSyncService).request({ tenantId: tenantOf(ctx), userId: ctx.userId });
      return { result: { runId: run.id }, summary: 'Leer ahora la tienda TioDomin · Solo se lee: no cambia nada en la tienda · Empieza en un minuto, más o menos' };
    }),
  ),
} satisfies ProposalActions;
