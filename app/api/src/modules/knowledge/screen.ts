// Qué competencia o producto tiene delante la persona. La web lo manda con cada mensaje;
// en la conversación queda lo último y la lista de lo que se ha visto.
import { z } from 'zod';

export const screenSchema = z.object({ competitorId: z.uuid().optional(), productId: z.uuid().optional() }).strict();
export type Screen = z.infer<typeof screenSchema>;

const MAX_SEEN = 20;
const seenSchema = z.object({ type: z.enum(['competitor', 'product']), id: z.uuid() });
const contextSchema = z.object({ screen: screenSchema.default({}), seen: z.array(seenSchema).default([]) });
export type Seen = z.infer<typeof seenSchema>;

const parse = (context: unknown) => contextSchema.safeParse(context).data ?? { screen: {}, seen: [] };
export const screenHistory = (context: unknown): Seen[] => parse(context).seen;

/** El contexto nuevo de la conversación, o null si la persona sigue viendo lo mismo o nada concreto. */
export function moveTo(context: unknown, screen: Screen | undefined): { screen: Screen; seen: Seen[] } | null {
  if (!screen?.competitorId && !screen?.productId) return null;
  const now = parse(context);
  if (now.screen.competitorId === screen.competitorId && now.screen.productId === screen.productId) return null;
  const added: Seen[] = [
    ...(screen.competitorId ? [{ type: 'competitor' as const, id: screen.competitorId }] : []),
    ...(screen.productId ? [{ type: 'product' as const, id: screen.productId }] : []),
  ];
  const seen = [...now.seen.filter((s) => !added.some((a) => a.type === s.type && a.id === s.id)), ...added].slice(-MAX_SEEN);
  return { screen, seen };
}
