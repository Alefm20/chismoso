import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ApiClient } from './api-client.js';

// Tools de Candidaturas (B2). Solo usan la API (DEC-016). El agente PREPARA: crea la
// candidatura, elige plantilla, deja el borrador con su vista previa y PROPONE el envío.
// Aprobar y enviar son solo de la persona (RULE-001, RULE-011): no hay tool para ello y
// la API además rechaza con 403 la aprobación y el envío a la clave del plugin.

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

interface Helpers {
  ok: (data: unknown) => Result;
  fail: (what: string, err: unknown) => Result;
}

const TEMPLATE_KEYS = ['executive', 'tech', 'corporate', 'creative', 'minimal'] as const;

export function registerApplicationTools(server: McpServer, api: ApiClient, { ok, fail }: Helpers, opts: { sessionId?: string } = {}) {
  server.registerTool(
    'prepare_application',
    {
      title: 'Preparar la candidatura de una oferta',
      description:
        'Crea o recupera la candidatura de una oferta (una por oferta). Si la empresa tiene un correo de contacto el canal es EMAIL (devuelve el destinatario y la plantilla sugerida con su motivo); si no, FORM (la persona presenta el formulario). Siguiente paso: preview_application_email.',
      inputSchema: z.object({ jobOpportunityId: z.string().uuid() }),
    },
    async ({ jobOpportunityId }) => {
      try {
        return ok(await api.post('/applications/prepare', { jobOpportunityId }));
      } catch (err) {
        return fail('No se pudo preparar la candidatura', err);
      }
    },
  );

  server.registerTool(
    'choose_email_template',
    {
      title: 'Elegir la plantilla del correo',
      description:
        'Elige, según el puesto y la empresa, la plantilla del correo entre las 5 fijas (executive, tech, corporate, creative, minimal) y devuelve `key` y `reason` (una línea). La persona puede cambiarla en la vista previa.',
      inputSchema: z.object({ applicationId: z.string().uuid() }),
      annotations: { readOnlyHint: true },
    },
    async ({ applicationId }) => {
      try {
        return ok(await api.get(`/applications/${applicationId}/email-template`));
      } catch (err) {
        return fail('No se pudo elegir la plantilla', err);
      }
    },
  );

  server.registerTool(
    'preview_application_email',
    {
      title: 'Preparar el correo de la candidatura y su vista previa',
      description:
        'Deja el borrador del correo con la plantilla y el CV adjunto (el adaptado de la candidatura; si no hay, se genera con el motor de CV y queda como artefacto) y devuelve la vista previa exacta: `html`, `text`, `attachment` (nombre y hash del PDF) y `draftId`. Escribes solo el asunto y el texto (párrafos separados por línea en blanco): el HTML sale de la plantilla y la firma, de los datos verificados del perfil. No aprueba ni envía; cambiar de plantilla o de texto rehace el borrador y la aprobación.',
      inputSchema: z.object({
        applicationId: z.string().uuid(),
        subject: z.string().trim().min(1).max(300),
        body: z.string().trim().min(1).max(20_000).describe('Texto del correo sin firma'),
        templateKey: z.enum(TEMPLATE_KEYS).optional().describe('Sin ella se usa la que elige choose_email_template'),
        attachCv: z.boolean().optional().describe('Adjuntar el CV (true por defecto)'),
      }),
    },
    async ({ applicationId, subject, body, templateKey, attachCv }) => {
      try {
        return ok(
          await api.post(`/applications/${applicationId}/email-preview`, {
            subject,
            body,
            ...(templateKey ? { templateKey } : {}),
            ...(attachCv === false ? { attachCv } : {}),
          }),
        );
      } catch (err) {
        return fail('No se pudo preparar el correo', err);
      }
    },
  );

  server.registerTool(
    'propose_application_send',
    {
      title: 'Proponer el envío del correo de la candidatura',
      description:
        'Propone enviar el borrador (draftId de preview_application_email). No envía ni aprueba. La persona debe PRIMERO revisar la vista previa (HTML y CV) en /applications/<id> y pulsar Aprobar allí; solo entonces la tarjeta, al confirmarla, lo envía el servidor (revisa límites y lista de no contactar). Sin esa aprobación o si algo cambió, la propuesta falla con needs_preview_approval y no sale nada. Díselo así: que abra la candidatura, apruebe, y luego confirme la tarjeta; no le pidas que escriba «sí».',
      inputSchema: z.object({ draftId: z.string().uuid() }),
    },
    async ({ draftId }) => {
      try {
        return ok(await api.post('/assistant/proposals', { tool: 'application_email', params: { draftId }, ...(opts.sessionId ? { sessionId: opts.sessionId } : {}) }));
      } catch (err) {
        return fail('No se pudo crear la propuesta de envío', err);
      }
    },
  );
}
