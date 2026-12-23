// B5-S2 · REQ-069 AC5. Lógica pura (sin Prisma ni reloj): qué recordatorios tocan ahora.
const H = 3_600_000;
// Margen del de 24 h: pasado este tiempo desde su hora, ya no se manda tarde.
const GRACE_24H_MS = 1 * H;

export type ReminderKind = '24h' | '1h';

export interface ReminderCandidate {
  id: string;
  status: string;
  startsAt: Date;
  createdAt: Date;
  reminder24hSentAt: Date | null;
  reminder1hSentAt: Date | null;
}

export function dueReminders(i: ReminderCandidate, now: Date): ReminderKind[] {
  if (i.status !== 'SCHEDULED') return [];
  const t = now.getTime();
  const start = i.startsAt.getTime();
  if (t >= start) return []; // ya pasó
  const due: ReminderKind[] = [];
  const at24 = start - 24 * H;
  // Creada con menos de 24 h de margen: el de 24 h no tiene sentido (no se manda tarde).
  if (!i.reminder24hSentAt && i.createdAt.getTime() <= at24 && t >= at24 && t < at24 + GRACE_24H_MS) due.push('24h');
  if (!i.reminder1hSentAt && t >= start - 1 * H) due.push('1h');
  return due;
}
