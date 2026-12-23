import { z } from 'zod';
import { NODE_TYPES } from './knowledge.catalog.js';

export const KNOWLEDGE_STATUSES = ['CONFIRMED', 'INFERRED', 'PENDING', 'REJECTED', 'OBSOLETE'] as const;
export const KNOWLEDGE_LAYERS = ['SEMANTIC', 'EPISODIC', 'STRATEGIC'] as const;

export const listNodesQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  type: z.enum(NODE_TYPES).optional(),
  status: z.enum(KNOWLEDGE_STATUSES).optional(),
  layer: z.enum(KNOWLEDGE_LAYERS).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListNodesQuery = z.infer<typeof listNodesQuerySchema>;

export const neighborsQuerySchema = z.object({
  depth: z.coerce.number().int().min(1).max(2).default(1),
  limit: z.coerce.number().int().min(1).max(150).default(80),
  includeRejected: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});
export type NeighborsQuery = z.infer<typeof neighborsQuerySchema>;

// Curación (RULE-016): confirmar, corregir (pasa a confirmado con origen
// USER), rechazar o marcar obsoleto. Nunca borra.
export const curateNodeSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('CONFIRM') }),
  z.object({
    decision: z.literal('CORRECT'),
    label: z.string().trim().min(1).max(300),
    value: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({ decision: z.literal('REJECT') }),
  z.object({ decision: z.literal('OBSOLETE') }),
]);
export type CurateNodeInput = z.infer<typeof curateNodeSchema>;

// S6 · Lo que el agente puede proponer desde el chat (RULE-016: queda
// PENDING hasta que la persona lo confirme). Nunca actividad:
// eso lo registra Chismoso con lo que realmente pasó.
export const PROPOSABLE_TYPES = ['Preference', 'Exclusion', 'Goal', 'Technology', 'Skill', 'Language', 'Learning'] as const;

export const proposeKnowledgeSchema = z.object({
  items: z
    .array(
      z.object({
        type: z.enum(PROPOSABLE_TYPES),
        label: z.string().trim().min(1).max(200),
        reason: z.string().trim().max(300).optional(),
        confidence: z.number().min(0).max(1).optional(),
      }),
    )
    .min(1)
    .max(10),
});
export type ProposeKnowledgeInput = z.infer<typeof proposeKnowledgeSchema>;

export const contextQuerySchema = z.object({
  focus: z.string().trim().max(100).optional(),
  // Lo que la persona tiene delante.
  competitorId: z.uuid().optional(),
  productId: z.uuid().optional(),
});
export type ContextQuery = z.infer<typeof contextQuerySchema>;
