/** La ficha que se está viendo, como la espera POST /assistant/sessions/{id}/messages. */
export type ChatScreen = { competitorId: string } | { productId: string };

const DETAIL = /^\/(competitors|products)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i;

/** Solo en /competitors/[id] y /products/[id] (nuestro producto). */
export function screenOf(pathname: string | null): ChatScreen | null {
  const [, section, id] = DETAIL.exec(pathname ?? "") ?? [];
  if (!id) return null;
  return section.toLowerCase() === "competitors" ? { competitorId: id } : { productId: id };
}

// Los 404 de la ficha (context-builder.ts en la API); los demás son de la conversación o de un adjunto.
const GONE: Record<string, string> = {
  "competencia no encontrada": "Esta competencia ya no existe o no tienes permiso para verla, así que el mensaje no se envió. Ve a otra pantalla y vuelve a enviarlo.",
  "producto no encontrado": "Este producto ya no existe o no tienes permiso para verlo, así que el mensaje no se envió. Ve a otra pantalla y vuelve a enviarlo.",
};

export const screenGoneText = (status: number, message: string | undefined) => (status === 404 && message ? (GONE[message] ?? null) : null);
