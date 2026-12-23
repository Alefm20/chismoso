import { z } from 'zod';
import { viewerOf } from '../../../../core/context/identity.js';
import { conflict, notFound } from '../../../../core/errors/app-error.js';
import { PROPOSABLE_TYPES } from '../../../knowledge/knowledge.schemas.js';
import { KnowledgeService } from '../../../knowledge/knowledge.service.js';
import { visibleNodes } from '../../../knowledge/visibility.js';
import type { ProposalApi } from '../proposal-api.js';
import { summaryOf } from '../proposal-text.js';
import type { ProposalActions } from './proposal-action.js';
import { type Done, quote, sameAsShown, visible, VISIBLE } from './same-as-shown.js';

const updateNodeSchema = z
  .object({ nodeId: z.uuid(), action: z.enum(['corregir', 'archivar']), label: z.string().trim().min(1).max(200).optional() })
  .strict()
  .refine((v) => (v.action === 'corregir') === (v.label !== undefined), 'el texto nuevo (label) va con corregir, y solo con corregir')
  .refine(visible, VISIBLE);

const updateNodeNow = (api: ProposalApi, { nodeId, label }: z.infer<typeof updateNodeSchema>): Promise<Done> =>
  // Sin `api.write`: `curate` deja su propio AuditEvent, sin el texto si no es de todos.
  api.together(async (tx) => {
    const ctx = api.request();
    const viewer = viewerOf(ctx);
    // Al proponer cuenta lo que se ve en un chat; al confirmar, lo que ve esa persona en Cerebro.
    const seen = visibleNodes(viewer, { chat: ctx.client === 'plugin' });
    await tx.$queryRaw`SELECT id FROM knowledge_node WHERE id = ${nodeId} FOR UPDATE`;
    const node = await tx.knowledgeNode.findFirst({ where: { AND: [{ id: nodeId }, seen] } });
    if (!node) throw notFound('Dato de la memoria no encontrado');
    if (!PROPOSABLE_TYPES.some((t) => t === node.type) || node.refEntityType) {
      throw conflict('KNOWLEDGE_DERIVED', 'Eso no se anotó en la memoria: sale de otro dato de la aplicación. Cambia o archiva ese dato y la memoria se actualiza sola');
    }
    if (node.status === 'OBSOLETE' || node.status === 'REJECTED') throw conflict('KNOWLEDGE_CLOSED', 'Ese dato ya está archivado o rechazado: se recupera en Cerebro');
    if (label === node.label) throw conflict('KNOWLEDGE_SAME', 'El dato ya dice eso: no hay nada que cambiar');
    const decision = label === undefined ? ({ decision: 'OBSOLETE' } as const) : ({ decision: 'CORRECT', label } as const);
    await api.service(KnowledgeService).curate(nodeId, decision, { kind: 'PERSON', tenantId: viewer.tenantId, userId: viewer.userId }, seen);
    return {
      result: { nodeId },
      summary:
        label === undefined
          ? summaryOf(`Archivar un dato de la memoria: ${quote(node.label)}`, 'El asistente deja de tenerlo en cuenta', 'No se borra: se puede recuperar en Cerebro')
          : summaryOf(`Corregir un dato de la memoria: ${quote(node.label)} → ${quote(label)}`, 'Queda confirmado para toda la empresa'),
    };
  });

// Corregir o archivar un dato anotado en la memoria. Lo confirma quien puede hacerlo en
// Cerebro; el asistente, que tiene vetado cerebro.editar, solo lo propone.
export const KNOWLEDGE_ACTIONS = {
  propose_knowledge_update: sameAsShown(
    {
      permission: 'cerebro.editar',
      proposeWith: 'cerebro.ver',
      hiddenSummary: 'Cambiar un dato de la memoria. El texto solo lo ven quien lo pidió y quien puede editar la memoria',
      schema: updateNodeSchema,
    },
    updateNodeNow,
  ),
} satisfies ProposalActions;
