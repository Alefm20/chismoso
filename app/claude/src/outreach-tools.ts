import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ApiClient } from './api-client.js';

// Tools del correo a un prospecto (S4). Solo usan la API (DEC-016). El agente PREPARA el
// borrador (destinatario = contacto EMAIL guardado de la empresa) y PROPONE el envío; aprobar y
// enviar son solo de la persona al confirmar la tarjeta (RULE-001, RULE-011). No hay tool que
// apruebe ni envíe, y el mensaje de LinkedIn nunca se envía: va solo como texto en la respuesta.

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

interface Helpers {
  ok: (data: unknown) => Result;
  fail: (what: string, err: unknown) => Result;
}

export function registerOutreachTools(server: McpServer, api: ApiClient, { ok, fail }: Helpers, opts: { sessionId?: string } = {}) {
  server.registerTool(
    'prepare_outreach_email',
    {
      title: 'Preparar el correo a un prospecto',
      description:
        'Crea el borrador del correo a una empresa objetivo (prospecto) y devuelve la vista previa exacta: destinatario, asunto, cuerpo (con la línea de baja si es primer contacto), `draftId` y `contentHash`. El destinatario es un contacto de tipo EMAIL de esa misma empresa (guardado con su fuente); la API lo rechaza si no es correo, es de otra empresa o está en la lista de no contactar. `contactChannelId` y `citedEvidenceIds` salen de la respuesta de create_company_target o update_company_research (`contacts[].id`, `evidence[].id`) o de search_companies (`company.contacts`); nunca inventes ids. Cita en `citedEvidenceIds` la evidencia del prospecto en la que se basa el problema que mencionas. No aprueba ni envía. Siguiente paso: propose_outreach_send.',
      inputSchema: z.object({
        companyTargetId: z.string().uuid(),
        contactChannelId: z.string().uuid().describe('Contacto EMAIL de la empresa'),
        subject: z.string().trim().min(1).max(300).refine((v) => !/[\r\n]/.test(v), 'el asunto es de una sola línea'),
        body: z.string().trim().min(1).max(20_000).describe('Texto del correo, centrado en el problema con evidencia'),
        citedEvidenceIds: z.array(z.string().uuid()).max(50).optional(),
        citedFactIds: z.array(z.string().uuid()).max(50).optional(),
      }),
    },
    async ({ companyTargetId, ...body }) => {
      try {
        return ok(await api.post(`/company-targets/${companyTargetId}/outreach-email`, body));
      } catch (err) {
        return fail('No se pudo preparar el correo', err);
      }
    },
  );

  server.registerTool(
    'propose_outreach_send',
    {
      title: 'Proponer el envío del correo al prospecto',
      description:
        'Propone enviar el borrador (draftId de prepare_outreach_email). No envía ni aprueba: crea una tarjeta con el destinatario, el asunto y el cuerpo exactos. Dile a la persona que lo revise y pulse Confirmar en la tarjeta: al confirmar aprueba ese contenido exacto y el servidor lo envía por la cola segura (revisa límites y lista de no contactar). Si el borrador cambió o el destinatario está en no contactar, falla sin enviar. No le pidas que escriba «sí».',
      inputSchema: z.object({ draftId: z.string().uuid() }),
    },
    async ({ draftId }) => {
      try {
        return ok(await api.post('/assistant/proposals', { tool: 'outreach_email', params: { draftId }, ...(opts.sessionId ? { sessionId: opts.sessionId } : {}) }));
      } catch (err) {
        return fail('No se pudo crear la propuesta de envío', err);
      }
    },
  );
}
