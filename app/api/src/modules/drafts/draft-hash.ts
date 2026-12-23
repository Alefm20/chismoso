import { createHash } from 'node:crypto';

// RULE-002: la aprobación se liga a esta combinación exacta; cualquier
// cambio en alguno de los tres invalida la aprobación previa.
export function computeDraftHash(input: {
  body: string;
  recipientChannelId: string;
  attachments: string[];
  // B2 · S10: dirección de correo normalizada del destinatario. La aprobación la incluye para
  // que cambiar ContactChannel.value (mismo id de canal) invalide lo aprobado. Sin ella, el
  // hash es el de siempre (contentHash del borrador).
  recipientAddress?: string;
}) {
  const payload = JSON.stringify({
    body: input.body,
    recipientChannelId: input.recipientChannelId,
    attachments: [...input.attachments].sort(),
    recipientAddress: input.recipientAddress,
  });
  return createHash('sha256').update(payload).digest('hex');
}
