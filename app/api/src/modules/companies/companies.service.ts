import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import {
  normalizeTechnologies,
  type CreateCompanyInput,
  type CreateContactChannelInput,
  type UpdateCompanyInput,
} from './companies.schemas.js';

export type CompanyActor = ClientName | 'system';

function actorTypeFor(client: CompanyActor) {
  if (client === 'plugin') return 'AGENT' as const;
  if (client === 'system') return 'SYSTEM' as const;
  return 'PERSON' as const;
}

@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    return this.prisma.company.findMany({ orderBy: { name: 'asc' } });
  }

  async get(id: string) {
    const company = await this.prisma.company.findUnique({ where: { id } });
    if (!company) throw new NotFoundException('company not found');
    return company;
  }

  // RULE-013: reconcilia por dominio, luego place_id de Maps, luego id de
  // OSM, luego nombre+ubicación normalizados — nunca duplica una empresa entre vías.
  async findOrCreate(rawInput: CreateCompanyInput, client: CompanyActor) {
    const input = withNameLocationKey(rawInput);
    const existing = await this.findMatch(input);
    if (existing) return existing;

    const company = await this.prisma.company.create({
      data: {
        ...input,
        ...(input.technologies ? { technologies: normalizeTechnologies(input.technologies) } : {}),
      },
    });
    await this.audit.record({
      actorType: actorTypeFor(client),
      actorId: client,
      action: 'company.created',
      entityType: 'Company',
      entityId: company.id,
      after: { name: company.name, domain: company.domain },
    });
    return company;
  }

  // Alta manual (DEC-042): además de las claves de RULE-013, reconcilia por
  // nombre normalizado (sin espacios sobrantes, sin distinguir mayúsculas)
  // para no duplicar una empresa que ya se descubrió por otra vía.
  async findOrCreateByNameOrDomain(input: CreateCompanyInput, client: CompanyActor) {
    const name = normalizeName(input.name);
    const existing =
      (await this.findMatch(input)) ??
      (await this.prisma.company.findFirst({
        where: { name: { equals: name, mode: 'insensitive' } },
        orderBy: { createdAt: 'asc' },
      }));
    if (existing) return existing;
    return this.findOrCreate({ ...input, name }, client);
  }

  // `null` vacía el campo (technologies: null -> []). Si nada cambia respecto
  // a lo guardado, devuelve la empresa sin escribir ni auditar.
  async update(id: string, input: UpdateCompanyInput, client: CompanyActor) {
    const before = await this.get(id);
    const data = {
      ...input,
      ...(input.technologies !== undefined
        ? { technologies: normalizeTechnologies(input.technologies ?? []) }
        : {}),
    };
    const changed = (Object.keys(data) as (keyof typeof data)[]).filter(
      (k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(data[k] ?? null),
    );
    if (changed.length === 0) return before;
    const company = await this.prisma.company.update({
      where: { id },
      data: Object.fromEntries(changed.map((k) => [k, data[k]])),
    });
    await this.audit.record({
      actorType: actorTypeFor(client),
      actorId: client,
      action: 'company.updated',
      entityType: 'Company',
      entityId: id,
      before: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])),
      after: Object.fromEntries(changed.map((k) => [k, company[k] ?? null])),
    });
    return company;
  }

  private async findMatch(rawInput: CreateCompanyInput) {
    const input = withNameLocationKey(rawInput);
    if (input.domain) {
      const byDomain = await this.prisma.company.findUnique({
        where: { domain: input.domain },
      });
      if (byDomain) return byDomain;
    }
    if (input.mapsPlaceId) {
      const byPlaceId = await this.prisma.company.findUnique({
        where: { mapsPlaceId: input.mapsPlaceId },
      });
      if (byPlaceId) return byPlaceId;
    }
    if (input.osmId) {
      const byOsmId = await this.prisma.company.findUnique({ where: { osmId: input.osmId } });
      if (byOsmId) return byOsmId;
    }
    if (input.normalizedNameLocation) {
      const byNameLocation = await this.prisma.company.findUnique({
        where: { normalizedNameLocation: input.normalizedNameLocation },
      });
      if (byNameLocation) return byNameLocation;
    }
    return null;
  }

  async listContacts(companyId: string) {
    return this.prisma.contactChannel.findMany({ where: { companyId } });
  }

  async addContact(companyId: string, input: CreateContactChannelInput, client: ClientName) {
    await this.get(companyId);
    const contact = await this.prisma.contactChannel.create({
      data: { companyId, ...input },
    });
    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'contact_channel.created',
      entityType: 'ContactChannel',
      entityId: contact.id,
      after: { type: contact.type, companyId },
    });
    return contact;
  }
}

// RULE-013: clave nombre+ubicación cuando la vía no la trae. Sin tildes, en
// minúsculas, sin puntuación ni espacios sobrantes, y con la ciudad (o, en
// su defecto, la dirección). Sin ubicación no se calcula: el nombre solo es
// demasiado ambiguo para fusionar empresas.
export function nameLocationKey(name: string, location: string | null | undefined) {
  const norm = (v: string) =>
    v
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const n = norm(name);
  const l = location ? norm(location) : '';
  return n && l ? `${n}|${l}` : undefined;
}

function withNameLocationKey(input: CreateCompanyInput): CreateCompanyInput {
  if (input.normalizedNameLocation) return input;
  const key = nameLocationKey(input.name, input.city ?? input.address);
  return key ? { ...input, normalizedNameLocation: key } : input;
}

function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, ' ');
}
