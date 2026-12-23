import { z } from 'zod';
import { MODEL_IDS } from './models/model-catalog.js';
import { screenSchema } from '../knowledge/screen.js';
import { SCOPE_KEYS } from './scopes/scope-keys.js';

export const ASSISTANT_MESSAGE_MAX_CHARS = 4000;

export const assistantScopeSchema = z.enum(SCOPE_KEYS);
export const assistantModelSchema = z.enum(MODEL_IDS);

// Tarjetas del chat vacío de una pantalla (GET /assistant/suggestions).
export const assistantSuggestionsQuerySchema = z
  .object({ scope: assistantScopeSchema.default('all') })
  .strict();
export type AssistantSuggestionsQuery = z.infer<typeof assistantSuggestionsQuerySchema>;

export const createAssistantSessionSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    // Ámbito del chat (página desde la que se abre); sin él, `all`.
    scope: assistantScopeSchema.default('all'),
    // Modelo inicial; sin él, el de configuración (Sonnet 5.5).
    model: assistantModelSchema.optional(),
  })
  .strict();
export type CreateAssistantSessionInput = z.infer<typeof createAssistantSessionSchema>;

export const sendAssistantMessageSchema = z
  .object({
    content: z.string().trim().min(1).max(ASSISTANT_MESSAGE_MAX_CHARS),
    // Cambia el modelo de la sesión desde este mensaje (queda guardado).
    model: assistantModelSchema.optional(),
    // Archivos subidos antes a esta conversación.
    attachmentIds: z.array(z.string().uuid()).max(4).optional(),
    // Competencia o producto que la persona tiene delante; 404 si no son de su empresa.
    screen: screenSchema.optional(),
  })
  .strict();
export type SendAssistantMessageInput = z.infer<typeof sendAssistantMessageSchema>;
