import { z } from 'zod';
import type { PermissionKey } from '../../../../core/auth/permission-registry.js';
import { conflict } from '../../../../core/errors/app-error.js';
import type { ProposalApi } from '../proposal-api.js';
import { needApi, type ProposalAction } from './proposal-action.js';

// Lo que se confirma es el resumen. Por eso cada acción hace la escritura y saca el
// resumen de lo que quedó: al proponer se ensaya y se deshace; al confirmar, si el
// resumen ya no es el que se enseñó, tampoco se guarda.

/** `summary`: lo que ve quien confirma. `result`: lo que queda en la propuesta al hacerla. */
export type Done = { summary: string; result: Record<string, string> };

type Options<P> = { permission: PermissionKey; proposeWith?: PermissionKey; effects?: boolean; hiddenSummary?: string; schema: z.ZodType<P> };

/** Ensaya `run` al proponer y, al confirmar, solo lo guarda si hace lo que se enseñó. */
export function sameAsShown<P>(options: Options<P>, run: (api: ProposalApi, params: P) => Promise<Done>): ProposalAction<P> {
  return {
    ...options,
    async prepare(params, ctx) {
      const api = needApi(ctx);
      const { summary } = await api.rehearse(() => run(api, params));
      return { summary, risk: 'write', prepared: { summary } };
    },
    async execute(params, ctx, prepared) {
      const api = needApi(ctx);
      // Todo en una transacción: si el resumen no coincide, se deshace.
      return api.together(async () => {
        const { summary, result } = await run(api, params);
        if (summary !== prepared.summary) throw conflict('PROPOSAL_STALE', 'Los datos cambiaron desde que se propuso: no se guardó nada. Pídela otra vez');
        return result;
      });
    },
  };
}

/** Un carácter invisible puede hacer que la tarjeta no enseñe lo que se guarda. */
export const visible = (v: unknown) => !/\p{Cf}/u.test(JSON.stringify(v));
export const VISIBLE = 'quita los caracteres invisibles del texto';

/** Archivar es lo más parecido a eliminar: la fila y su historial se conservan. */
export const archiving = z.enum(['archivar', 'recuperar']);

/** Texto ajeno dentro del resumen: siempre entre comillas que él mismo no puede cerrar. */
export const quote = (s: string) => `«${s.replace(/[«»]/g, '"')}»`;
