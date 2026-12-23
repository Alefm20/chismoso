// Competencias y sus contactos cifrados. Listas, fichas y escrituras nunca devuelven
// contactos: leerlos exige contactos.ver y cada lectura deja un AuditEvent
// `contactos.leer` en su misma transacción (el interceptor solo audita escrituras).
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { notFound, unprocessable } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { likeWords } from '../catalog/catalog.service.js';
import { normalize } from '../catalog/excel-import.js';
import { ContactCipher } from './contact-cipher.js';
import { competitorInclude, competitorView } from './market-views.js';
import type { CompetitorsQuerySchema, CreateCompetitorSchema, CreateContactSchema, UpdateCompetitorSchema, UpdateContactSchema } from './market.schemas.js';

export const CONTACTS_READ_ACTION = 'contactos.leer';

type ContactRow = { id: string; nameEnc: Uint8Array | null; phoneEnc: Uint8Array | null; emailEnc: Uint8Array | null; createdAt: Date };

@Injectable()
export class CompetitorsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly cipher: ContactCipher,
  ) {}

  /** Nombre normalizado para reconocer una competencia repetida. */
  static nameKey(name: string) {
    return normalize(name);
  }

  async list(ctx: RequestCtx, q: z.infer<typeof CompetitorsQuerySchema>) {
    const where: Prisma.CompetitorWhereInput = {
      archivedAt: q.archived ? { not: null } : null,
      ...(q.province ? { province: { equals: q.province.replace(/[\\%_]/g, (c) => `\\${c}`), mode: 'insensitive' } } : {}),
      ...(q.channel ? { channels: { has: q.channel } } : {}),
      ...(q.category ? { categories: { has: q.category } } : {}),
      ...(q.brand ? { brands: { has: q.brand } } : {}),
      AND: likeWords(q.q).map((like) => ({ name: { contains: like.slice(1, -1), mode: 'insensitive' } })),
    };
    return this.db.run(tenantOf(ctx), async (tx) => {
      const items = await tx.competitor.findMany({ where, include: competitorInclude, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize });
      const total = await tx.competitor.count({ where });
      return { items: items.map(competitorView), total, page: q.page, pageSize: q.pageSize };
    });
  }

  private async find(tx: TenantTx, id: string, archived = false) {
    assertUuid(id);
    const c = await tx.competitor.findFirst({ where: { id, ...(archived ? {} : { archivedAt: null }) }, include: competitorInclude });
    if (!c) throw notFound('Competencia no encontrada');
    return c;
  }

  /** Ficha, también archivada, con sus últimos 50 cambios. */
  async get(ctx: RequestCtx, id: string) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const c = await this.find(tx, id, true);
      const events = await tx.auditEvent.findMany({
        where: { entityType: 'competitor', entityId: c.id, action: { not: CONTACTS_READ_ACTION } },
        orderBy: { occurredAt: 'desc' },
        take: 50,
      });
      const history = events.map((e) => ({ at: e.occurredAt.toISOString(), action: e.action, actorId: e.actorId, before: e.before, after: e.after }));
      return { ...competitorView(c), history };
    });
  }

  async create(ctx: RequestCtx, input: z.infer<typeof CreateCompetitorSchema>) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      const c = await tx.competitor.create({ data: { tenantId, ...input }, include: competitorInclude });
      const view = competitorView(c);
      this.db.describe({ entityId: c.id, before: null, after: view });
      return view;
    });
  }

  async update(ctx: RequestCtx, id: string, input: z.infer<typeof UpdateCompetitorSchema>) {
    const { archived, ...data } = input;
    return this.db.run(tenantOf(ctx), async (tx) => {
      const before = await this.find(tx, id, archived === false);
      const after = await tx.competitor.update({ where: { id: before.id }, data: { ...data, ...(archived === false ? { archivedAt: null } : {}) }, include: competitorInclude });
      const view = competitorView(after);
      this.db.describe({ entityId: id, before: competitorView(before), after: view });
      return view;
    });
  }

  async archive(ctx: RequestCtx, id: string) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const before = await this.find(tx, id);
      const after = await tx.competitor.update({ where: { id: before.id }, data: { archivedAt: new Date() }, include: competitorInclude });
      this.db.describe({ entityId: id, before: competitorView(before), after: competitorView(after) });
      return { ok: true as const };
    });
  }

  // ---------- Contactos ----------
  private static savedView(c: ContactRow) {
    return { id: c.id, hasName: Boolean(c.nameEnc), hasPhone: Boolean(c.phoneEnc), hasEmail: Boolean(c.emailEnc), createdAt: c.createdAt.toISOString() };
  }

  /** Lo que queda en la auditoría de una escritura: qué datos hay, nunca cuáles. */
  private static redacted(c: ContactRow) {
    return { contactId: c.id, nombre: Boolean(c.nameEnc), telefono: Boolean(c.phoneEnc), correo: Boolean(c.emailEnc) };
  }

  /** Descifra los contactos y registra la lectura. */
  async readContacts(ctx: RequestCtx, competitorId: string) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      const c = await this.find(tx, competitorId, true);
      this.cipher.assertConfigured();
      const rows = await tx.competitorContact.findMany({ where: { competitorId: c.id, archivedAt: null }, orderBy: { createdAt: 'asc' } });
      const contacts = rows.map((r) => ({
        id: r.id,
        name: this.cipher.decrypt(r.nameEnc),
        phone: this.cipher.decrypt(r.phoneEnc),
        email: this.cipher.decrypt(r.emailEnc),
        createdAt: r.createdAt.toISOString(),
      }));
      await this.audit.record(
        { tenantId, actorType: 'PERSON', actorId: ctx.userId, userId: ctx.userId, action: CONTACTS_READ_ACTION, entityType: 'competitor', entityId: c.id, after: { contactIds: rows.map((r) => r.id) }, ip: ctx.ip },
        tx,
      );
      return contacts;
    });
  }

  async createContact(ctx: RequestCtx, competitorId: string, input: z.infer<typeof CreateContactSchema>) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      const c = await this.find(tx, competitorId);
      const row = await tx.competitorContact.create({
        data: {
          tenantId,
          competitorId: c.id,
          nameEnc: this.cipher.encrypt(input.name),
          phoneEnc: this.cipher.encrypt(input.phone),
          emailEnc: this.cipher.encrypt(input.email),
          phoneHash: this.cipher.phoneHash(input.phone),
        },
      });
      this.db.describe({ entityId: c.id, before: null, after: { contacto: 'añadido', ...CompetitorsService.redacted(row) } });
      return CompetitorsService.savedView(row);
    });
  }

  private async findContact(tx: TenantTx, competitorId: string, contactId: string) {
    assertUuid(contactId);
    const c = await this.find(tx, competitorId);
    const contact = await tx.competitorContact.findFirst({ where: { id: contactId, competitorId: c.id, archivedAt: null } });
    if (!contact) throw notFound('Contacto no encontrado');
    return contact;
  }

  async updateContact(ctx: RequestCtx, competitorId: string, contactId: string, input: z.infer<typeof UpdateContactSchema>) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const before = await this.findContact(tx, competitorId, contactId);
      const row = await tx.competitorContact.update({
        where: { id: contactId },
        data: {
          ...(input.name !== undefined ? { nameEnc: this.cipher.encrypt(input.name) } : {}),
          ...(input.phone !== undefined ? { phoneEnc: this.cipher.encrypt(input.phone), phoneHash: this.cipher.phoneHash(input.phone) } : {}),
          ...(input.email !== undefined ? { emailEnc: this.cipher.encrypt(input.email) } : {}),
        },
      });
      if (!row.nameEnc && !row.phoneEnc && !row.emailEnc) throw unprocessable('CONTACT_EMPTY', 'El contacto se quedaría sin datos: archívalo');
      this.db.describe({ entityId: competitorId, before: CompetitorsService.redacted(before), after: { contacto: 'editado', campos: Object.keys(input), ...CompetitorsService.redacted(row) } });
      return CompetitorsService.savedView(row);
    });
  }

  async archiveContact(ctx: RequestCtx, competitorId: string, contactId: string) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const before = await this.findContact(tx, competitorId, contactId);
      await tx.competitorContact.update({ where: { id: contactId }, data: { archivedAt: new Date() } });
      this.db.describe({ entityId: competitorId, before: CompetitorsService.redacted(before), after: { contacto: 'archivado', contactId } });
      return { ok: true as const };
    });
  }
}
