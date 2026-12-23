import type { TenantTx } from '../prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const STALE_AFTER_HOURS = 26;

// Canales que deben leerse a diario. CON_ERROR sigue contando: que un canal falle
// no puede ser lo que calle el aviso.
const DAILY = { archivedAt: null, dailyHour: { not: null }, status: { in: ['ACTIVO', 'CON_ERROR'] } } satisfies Prisma.SourceChannelWhereInput;

export type Freshness = {
  /** not_scheduled: sin canales diarios · waiting: aún sin la primera, dentro de plazo · late: fuera de plazo. */
  status: 'not_scheduled' | 'waiting' | 'ok' | 'late';
  dailyChannels: number;
  lastSuccessAt: Date | null;
  /** Identifica la incidencia mientras no haya otra recogida correcta. */
  incident: string | null;
};

/**
 * Última recogida correcta de los canales diarios de la empresa de `tx`. Correcta:
 * COMPLETADA, con hora de fin y con algún producto. Basta un canal; el fallo de uno
 * suelto lo cuenta su propia salud.
 */
export async function collectionFreshness(tx: TenantTx, now = new Date()): Promise<Freshness> {
  const channels = await tx.sourceChannel.findMany({
    where: DAILY,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, updatedAt: true, runs: { orderBy: { startedAt: 'asc' }, take: 1, select: { startedAt: true } } },
  });
  if (channels.length === 0) return { status: 'not_scheduled', dailyChannels: 0, lastSuccessAt: null, incident: null };

  const success = await tx.scrapeRun.findFirst({
    where: { channel: DAILY, status: 'COMPLETADA', endedAt: { not: null }, itemsExtracted: { gt: 0 } },
    orderBy: { endedAt: 'desc' },
    select: { id: true, endedAt: true },
  });
  // Nunca leídos: desde el primer intento, porque cada intento puede tocar updatedAt.
  const since = success?.endedAt?.getTime() ?? Math.min(...channels.map((c) => (c.runs[0]?.startedAt ?? c.updatedAt).getTime()));
  const late = now.getTime() - since > STALE_AFTER_HOURS * 3_600_000;
  return {
    status: late ? 'late' : success ? 'ok' : 'waiting',
    dailyChannels: channels.length,
    lastSuccessAt: success?.endedAt ?? null,
    incident: success ? success.id : `nunca:${channels[0].id}`,
  };
}
