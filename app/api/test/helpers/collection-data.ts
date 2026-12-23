import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient, SourceChannel } from '../../src/generated/prisma/client.js';

export const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);

/** Canal con lectura diaria, salvo que se diga otra cosa. */
export function createChannel(owner: PrismaClient, tenantId: string, over: Partial<Prisma.SourceChannelUncheckedCreateInput> = {}) {
  return owner.sourceChannel.create({
    data: { tenantId, name: 'Canal de prueba', baseUrl: `https://${randomUUID()}.example`, type: 'COMPETIDOR', status: 'ACTIVO', dailyHour: 6, ...over },
  });
}

/** Lectura terminada con productos, salvo que se diga otra cosa. */
export function createRun(owner: PrismaClient, channel: SourceChannel, over: Partial<Prisma.ScrapeRunUncheckedCreateInput> & { endedAt: Date | null }) {
  const startedAt = over.endedAt ? new Date(over.endedAt.getTime() - 60_000) : new Date();
  return owner.scrapeRun.create({ data: { tenantId: channel.tenantId, channelId: channel.id, startedAt, status: 'COMPLETADA', itemsExtracted: 10, ...over } });
}
