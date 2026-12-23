import type { MimeAttachment } from './mime.js';

export interface MailSendInput {
  recipientChannelId: string;
  // S10: dirección normalizada que validó SendGuard. El sender no envía si el canal ya no la tiene.
  recipientAddress: string;
  subject: string;
  body: string;
  attachments: string[];
  // Opcionales (B2): cuerpo HTML alternativo y adjuntos binarios ya aprobados.
  // Sin ellos el envío es el text/plain de siempre.
  html?: string;
  mimeAttachments?: MimeAttachment[];
  // Message-ID propio del intento (sin <>), para conciliar con Enviados.
  messageId?: string;
  // Cancelación y tiempo máximo reales de la petición al proveedor.
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface MailSendResult {
  providerMessageId: string;
  // Hilo del proveedor (Gmail threadId), si lo hay; sirve para casar respuestas.
  threadId?: string;
}

// Error controlado del envío: el servicio lo registra como CommunicationEvent
// ERROR (RULE-012) en vez de dejar escapar un 500 opaco.
export type MailSendErrorCode =
  | 'NO_ACCOUNT'
  | 'ACCOUNT_EXPIRED'
  | 'ACCOUNT_REVOKED'
  | 'INVALID_RECIPIENT'
  | 'ATTACHMENTS_UNSUPPORTED'
  // Reintentable: seguro que NO salió (sin conexión, 429, cuota).
  | 'PROVIDER_ERROR'
  // Definitivo: el proveedor rechazó la petición (4xx restantes); no se reintenta.
  | 'PROVIDER_REJECTED'
  // No se sabe si salió (timeout, reset, 5xx, sin pistas): nunca se reintenta solo.
  | 'OUTCOME_UNKNOWN';

export class MailSendError extends Error {
  constructor(
    readonly code: MailSendErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MailSendError';
  }
}

// DEC-015: la implementación real es Gmail API (OAuth) desde el backend
// (GmailMailSender); StubMailSender queda para tests y entornos sin GOOGLE_*.
export const MAIL_SENDER = Symbol('MAIL_SENDER');

export interface MailSender {
  // true si el envío sale con la cuenta Gmail conectada: la guardia de envío
  // comprueba entonces que esté CONNECTED antes de gastar la aprobación.
  readonly requiresAccount?: boolean;
  send(input: MailSendInput): Promise<MailSendResult>;
  // Busca en Enviados el correo con ese Message-ID (conciliación). Lanza si no puede consultar.
  findSent?(messageId: string): Promise<{ providerMessageId: string; threadId?: string } | null>;
}
