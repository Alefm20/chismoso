import { z } from 'zod';
import { DATA_NOTE, query } from './tool-input.js';
import type { RegisterTools } from './tool-types.js';

// Tools del Resumen y de los avisos: solo leen, y solo lo que puede ver la persona.

interface Notice {
  id: string;
  kind: string;
  severity: string;
  title: string;
  body: string | null;
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  count: number;
  lastAt: string | null;
  createdAt: string;
  readAt: string | null;
}

export const registerOpsTools: RegisterTools = (server, api, { ok, fail }) => {
  server.registerTool(
    'get_summary',
    {
      title: 'Ver el resumen',
      description:
        'Da lo que enseña el Resumen: `attention` (lo pendiente, con su número), `priceChanges` (cambios de precio de la competencia; `product` es el producto nuestro emparejado y `total` los cuenta todos aunque `items` traiga diez), `channels` (canales de recogida ROTO o DEGRADADO y el motivo) y `activity`. Solo lee. Un bloque null significa que el rol de la persona no puede verlo: dilo así, no que no haya nada. `changePct` null: no se puede comparar.',
      inputSchema: z.object({ period: z.enum(['7', '30']).default('7').describe('Días que abarca') }),
      annotations: { readOnlyHint: true },
    },
    async ({ period }) => {
      try {
        const summary = await api.get<Record<string, unknown>>(`/summary?${query({ period })}`);
        return ok({ note: DATA_NOTE, ...summary });
      } catch (err) {
        return fail('No se pudo leer el resumen', err);
      }
    },
  );

  server.registerTool(
    'list_notifications',
    {
      title: 'Ver los avisos',
      description:
        'Lista los avisos que puede ver la persona, lo último que pasó primero. `count` es cuántas veces se repitió y `at`, la última. Solo lee: no los marca como leídos, eso lo hace la persona en la pantalla. `link` es la pantalla donde se atiende.',
      inputSchema: z.object({
        unreadOnly: z.boolean().default(false).describe('Solo los que no ha leído'),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ unreadOnly, limit }) => {
      try {
        const rows = await api.get<Notice[]>(`/notifications?${query({ unread: unreadOnly ? 'true' : undefined, limit })}`);
        return ok({
          note: DATA_NOTE,
          notifications: rows.map((n) => ({
            kind: n.kind, severity: n.severity, title: n.title, body: n.body, link: n.link, entityType: n.entityType, entityId: n.entityId,
            count: n.count, at: n.lastAt ?? n.createdAt, read: n.readAt !== null,
          })),
        });
      } catch (err) {
        return fail('No se pudieron leer los avisos', err);
      }
    },
  );
};
