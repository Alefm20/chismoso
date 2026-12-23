import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { AuditActorType, DoNotContactKind, DoNotContactReason } from '../../generated/prisma/enums.js';
import { cleanValue, inferKind, isDomainShape, isEmailShape, normalizeValue, type AddDoNotContactInput } from './do-not-contact.schemas.js';

export interface DoNotContactView {
  id: string;
  kind: DoNotContactKind;
  reason: DoNotContactReason;
  note: string | null;
  value: string;
  createdBy: AuditActorType;
  createdAt: Date;
}

// REQ-095 · DEC-101 (uso personal, un único usuario): se guarda el valor
// normalizado y su hash SHA-256 (para buscar); la lista es perpetua.
// Sufijos públicos de dos niveles frecuentes (lista cerrada, sin dependencias):
// «co.uk» o «com.ve» nunca cuentan como dominio padre bloqueado.
const PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk',
  'com.es', 'org.es', 'nom.es', 'gob.es', 'edu.es',
  'com.ve', 'net.ve', 'org.ve', 'co.ve', 'gob.ve', 'edu.ve',
  'com.ar', 'net.ar', 'org.ar', 'gob.ar', 'edu.ar',
  'com.mx', 'net.mx', 'org.mx', 'gob.mx', 'edu.mx',
  'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br',
  'com.co', 'net.co', 'org.co', 'gov.co', 'edu.co',
  'com.pe', 'com.cl', 'com.uy', 'com.ec', 'com.bo', 'com.py', 'com.pa', 'com.do', 'com.gt', 'com.pr',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.nz', 'org.nz', 'co.jp', 'or.jp', 'ne.jp', 'co.in', 'org.in', 'co.za', 'com.tr', 'com.cn', 'com.hk', 'com.sg', 'com.pt',
]);

@Injectable()
export class DoNotContactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  normalize(value: string, kind: DoNotContactKind): string {
    return normalizeValue(value, kind);
  }

  hash(value: string, kind: DoNotContactKind): string {
    return createHash('sha256').update(this.normalize(value, kind)).digest('hex');
  }

  // Bloquea si el email o su dominio están en la lista (lo usa la guardia de envío).
  // Se limpia como en add (mailto:, «Nombre <x@y>», punto final, mayúsculas);
  // ante la duda se bloquea: sin forma de email tras limpiar (o vacío) devuelve true.
  async isBlocked(email: string): Promise<boolean> {
    const normalized = this.normalize(email, 'EMAIL');
    if (!isEmailShape(normalized)) return true;
    const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
    const hit = await this.prisma.doNotContact.findFirst({
      where: {
        OR: [
          { kind: 'EMAIL', valueHash: this.hash(normalized, 'EMAIL') },
          ...this.listedDomainCandidates(domain).map((d) => ({ kind: 'DOMAIN' as const, valueHash: this.hash(d, 'DOMAIN') })),
        ],
      },
      select: { id: true },
    });
    return hit !== null;
  }

  // Única función de «el dominio del destinatario está en la lista» (DEC-102):
  // el dominio y cada dominio padre, sin llegar al TLD solo ni a un sufijo público
  // de dos niveles (a.b.empresa.com -> a.b.empresa.com, b.empresa.com, empresa.com).
  private listedDomainCandidates(domain: string): string[] {
    const labels = domain.split('.');
    const out = [domain];
    for (let i = 1; i < labels.length - 1; i++) {
      const parent = labels.slice(i).join('.');
      if (!PUBLIC_SUFFIXES.has(parent)) out.push(parent);
    }
    return out;
  }

  async list(): Promise<DoNotContactView[]> {
    const rows = await this.prisma.doNotContact.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map(toView);
  }

  async add(input: AddDoNotContactInput, actor: AuditActorType, actorId?: string): Promise<DoNotContactView> {
    const kind: DoNotContactKind = input.kind ?? inferKind(cleanValue(input.value));
    const normalized = this.normalize(input.value, kind);
    // Misma validación que el schema HTTP: add() también lo llaman la baja automática y el rebote.
    if (!(kind === 'EMAIL' ? isEmailShape(normalized) : isDomainShape(normalized))) {
      throw new BadRequestException(`value is not a valid ${kind.toLowerCase()}`);
    }
    const valueHash = this.hash(normalized, kind);
    const existing = await this.prisma.doNotContact.findUnique({ where: { kind_valueHash: { kind, valueHash } } });
    if (existing) return toView(existing);
    let row;
    try {
      row = await this.prisma.doNotContact.create({
        data: {
          kind,
          valueHash,
          value: normalized,
          reason: input.reason,
          note: input.note ?? null,
          createdBy: actor,
        },
      });
    } catch (e) {
      // Alta simultánea: gana la primera; no se audita la segunda.
      if ((e as { code?: string }).code !== 'P2002') throw e;
      const winner = await this.prisma.doNotContact.findUnique({ where: { kind_valueHash: { kind, valueHash } } });
      if (!winner) throw e;
      return toView(winner);
    }
    await this.audit.record({
      actorType: actor,
      actorId,
      action: 'do_not_contact.added',
      entityType: 'DoNotContact',
      entityId: row.id,
      after: { kind, reason: input.reason, value: normalized },
    });
    return toView(row);
  }

  // Quitar de la lista (volver a poder escribir) es decisión de la persona.
  async remove(id: string, client: ClientName) {
    if (client !== 'web') {
      await this.audit.record({
        actorType: 'AGENT',
        actorId: client,
        action: 'do_not_contact.remove_denied',
        entityType: 'DoNotContact',
        entityId: id,
      });
      throw new ForbiddenException('only the person can remove a do-not-contact entry');
    }
    const row = await this.prisma.doNotContact.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('do-not-contact entry not found');
    try {
      await this.prisma.doNotContact.delete({ where: { id } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2025') throw new NotFoundException('do-not-contact entry not found');
      throw e;
    }
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'do_not_contact.removed',
      entityType: 'DoNotContact',
      entityId: id,
      before: { kind: row.kind, reason: row.reason, value: row.value },
    });
    return { id };
  }
}

function toView(row: {
  id: string;
  kind: DoNotContactKind;
  reason: DoNotContactReason;
  note: string | null;
  value: string;
  createdBy: AuditActorType;
  createdAt: Date;
}): DoNotContactView {
  return {
    id: row.id,
    kind: row.kind,
    reason: row.reason,
    note: row.note,
    value: row.value,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}
