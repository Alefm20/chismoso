import { Injectable } from '@nestjs/common';
import { Prisma, type MailContact } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';

export function normalizeEmail(email: string): string | null {
  const value = email.trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return null;
  return value;
}

// Proveedores públicos: su dominio nunca identifica a una empresa, aunque
// alguna Company lo tenga (por error) como domain.
export const PUBLIC_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'yahoo.com', 'yahoo.es', 'icloud.com', 'me.com', 'mac.com', 'proton.me',
  'protonmail.com', 'gmx.com', 'gmx.es', 'aol.com', 'zoho.com', 'yandex.com', 'mail.com',
]);

// DEC-048: un hilo por dirección de empresa. Solo existen MailContact para
// direcciones que son ContactChannel EMAIL o del dominio de una Company.
@Injectable()
export class MailContactsService {
  constructor(private readonly prisma: PrismaService) {}

  // Mismo backfill que la migración 20261121032407_mail_contacts: crea las
  // MailContact que falten para ContactChannel EMAIL. Idempotente; devuelve
  // cuántas creó.
  async syncFromContactChannels(): Promise<number> {
    return this.prisma.$executeRaw`
      INSERT INTO "MailContact" ("id", "email", "contactChannelId", "companyId", "unreadCount", "createdAt", "updatedAt")
      SELECT DISTINCT ON (lower(trim(cc."value")))
          gen_random_uuid()::text, lower(trim(cc."value")), cc."id", cc."companyId", 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      FROM "ContactChannel" cc
      WHERE cc."type" = 'EMAIL'
        AND position('@' in trim(cc."value")) > 1
        AND right(trim(cc."value"), 1) <> '@'
      ORDER BY lower(trim(cc."value")), cc."createdAt", cc."id"
      ON CONFLICT DO NOTHING`;
  }

  // Para el worker de sincronización: MailContact existente; si no, la crea
  // si la dirección es un ContactChannel EMAIL (cubre canales creados tras el
  // backfill) o su dominio coincide con Company.domain; si no, null.
  async resolveContactForAddress(email: string): Promise<MailContact | null> {
    const normalized = normalizeEmail(email);
    if (!normalized) return null;

    const existing = await this.prisma.mailContact.findUnique({ where: { email: normalized } });
    if (existing) return existing;

    const [channel] = await this.prisma.$queryRaw<{ id: string; companyId: string }[]>`
      SELECT cc."id", cc."companyId" FROM "ContactChannel" cc
      WHERE cc."type" = 'EMAIL' AND lower(trim(cc."value")) = ${normalized}
        AND NOT EXISTS (SELECT 1 FROM "MailContact" mc WHERE mc."contactChannelId" = cc."id")
      ORDER BY cc."createdAt", cc."id"
      LIMIT 1`;
    if (channel) {
      return this.upsert(normalized, { contactChannelId: channel.id, companyId: channel.companyId });
    }

    const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
    if (PUBLIC_MAIL_DOMAINS.has(domain)) return null;
    const company = await this.prisma.company.findFirst({
      where: { domain: { equals: domain, mode: 'insensitive' } },
    });
    if (company) return this.upsert(normalized, { companyId: company.id });

    return null;
  }

  // Dos procesos pueden resolver la misma dirección (o el mismo canal) a la
  // vez: ante P2002 se relee la fila ganadora por email.
  private async upsert(email: string, data: { contactChannelId?: string; companyId: string }) {
    try {
      return await this.prisma.mailContact.upsert({
        where: { email },
        create: { email, ...data },
        update: {},
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const winner = await this.prisma.mailContact.findUnique({ where: { email } });
        if (winner) return winner;
        // Choque por contactChannelId con otra dirección: alta sin canal.
        return this.prisma.mailContact.upsert({
          where: { email },
          create: { email, companyId: data.companyId },
          update: {},
        });
      }
      throw err;
    }
  }
}
