import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { DoNotContactService } from './do-not-contact.service.js';

const sha = (v: string) => createHash('sha256').update(v).digest('hex');

function fakes() {
  const rows: Record<string, any>[] = [];
  let raceRow: Record<string, any> | null = null;
  const prisma = {
    doNotContact: {
      findUnique: vi.fn().mockImplementation(({ where }) => {
        if (where.id) return Promise.resolve(rows.find((r) => r.id === where.id) ?? null);
        const { kind, valueHash } = where.kind_valueHash;
        return Promise.resolve(rows.find((r) => r.kind === kind && r.valueHash === valueHash) ?? null);
      }),
      findFirst: vi.fn().mockImplementation(({ where }) =>
        Promise.resolve(
          rows.find((r) => where.OR.some((c: any) => c.kind === r.kind && c.valueHash === r.valueHash)) ?? null,
        ),
      ),
      findMany: vi.fn().mockImplementation(() => Promise.resolve(rows)),
      create: vi.fn().mockImplementation(({ data }) => {
        if (raceRow) {
          rows.push(raceRow);
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        }
        const row = { id: `id-${rows.length + 1}`, createdAt: new Date(), ...data };
        rows.push(row);
        return Promise.resolve(row);
      }),
      delete: vi.fn().mockImplementation(({ where }) => {
        const i = rows.findIndex((r) => r.id === where.id);
        if (i < 0) throw Object.assign(new Error('missing'), { code: 'P2025' });
        rows.splice(i, 1);
        return Promise.resolve({});
      }),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  const service = new DoNotContactService(prisma as never, audit as never);
  return { prisma, audit, service, rows, setRace: (r: Record<string, any>) => (raceRow = r) };
}

describe('DoNotContactService', () => {
  it('normaliza email (minúsculas, trim) y dominio (sin @ ni www)', () => {
    const { service } = fakes();
    expect(service.normalize('  Jobs@ACME.com ', 'EMAIL')).toBe('jobs@acme.com');
    expect(service.normalize(' @WWW.Acme.COM ', 'DOMAIN')).toBe('acme.com');
  });

  it('hash es SHA-256 hex del valor normalizado', () => {
    const { service } = fakes();
    expect(service.hash('Jobs@Acme.com', 'EMAIL')).toBe(sha('jobs@acme.com'));
    expect(service.hash('www.acme.com', 'DOMAIN')).toBe(sha('acme.com'));
  });

  it('add infiere el kind, guarda hash y valor normalizado y audita (DEC-101)', async () => {
    const { service, rows, audit } = fakes();
    const res = await service.add({ value: 'Jane@Acme.com', reason: 'MANUAL', note: 'pidió parar' }, 'PERSON');
    expect(rows[0]).toMatchObject({ kind: 'EMAIL', valueHash: sha('jane@acme.com'), value: 'jane@acme.com', createdBy: 'PERSON' });
    expect(res.value).toBe('jane@acme.com');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'do_not_contact.added', actorType: 'PERSON' }));
  });

  it('add es idempotente por (kind, hash): no duplica ni vuelve a auditar', async () => {
    const { service, rows, audit } = fakes();
    const a = await service.add({ value: 'acme.com', kind: 'DOMAIN', reason: 'MANUAL' }, 'PERSON');
    const b = await service.add({ value: 'WWW.ACME.COM', kind: 'DOMAIN', reason: 'UNSUBSCRIBE' }, 'SYSTEM');
    expect(rows).toHaveLength(1);
    expect(b.id).toBe(a.id);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('isBlocked: bloquea por email exacto y por dominio; no por otros', async () => {
    const { service } = fakes();
    await service.add({ value: 'x@one.com', reason: 'MANUAL' }, 'PERSON');
    await service.add({ value: 'two.com', kind: 'DOMAIN', reason: 'MANUAL' }, 'PERSON');
    expect(await service.isBlocked('X@One.com')).toBe(true);
    expect(await service.isBlocked('y@one.com')).toBe(false);
    expect(await service.isBlocked('anyone@Two.com')).toBe(true);
    expect(await service.isBlocked('anyone@three.com')).toBe(false);
  });

  it('DEC-102: bloquear un dominio bloquea también sus subdominios (cualquier nivel), nunca el TLD', async () => {
    const { service } = fakes();
    await service.add({ value: 'empresa.com', kind: 'DOMAIN', reason: 'MANUAL' }, 'PERSON');
    expect(await service.isBlocked('a@sub.empresa.com')).toBe(true);
    expect(await service.isBlocked('a@a.b.empresa.com')).toBe(true);
    expect(await service.isBlocked('a@otraempresa.com')).toBe(false);
    expect(await service.isBlocked('a@xempresa.com')).toBe(false);
    // un bloqueo de subdominio no sube al padre
    const f = fakes();
    await f.service.add({ value: 'mail.acme.com', kind: 'DOMAIN', reason: 'MANUAL' }, 'PERSON');
    expect(await f.service.isBlocked('a@acme.com')).toBe(false);
    expect(await f.service.isBlocked('a@x.mail.acme.com')).toBe(true);
  });

  it('DEC-102: sufijos públicos de dos niveles no se prueban como dominio bloqueado', async () => {
    const { service } = fakes();
    await service.add({ value: 'empresa.co.uk', kind: 'DOMAIN', reason: 'MANUAL' }, 'PERSON');
    expect(await service.isBlocked('a@sub.empresa.co.uk')).toBe(true);
    expect(await service.isBlocked('a@otro.co.uk')).toBe(false);
    const f = fakes();
    await f.service.add({ value: 'co.uk', kind: 'DOMAIN', reason: 'MANUAL' }, 'PERSON');
    expect(await f.service.isBlocked('a@co.uk')).toBe(true); // coincidencia exacta del propio dominio
    expect(await f.service.isBlocked('a@otro.co.uk')).toBe(false); // «co.uk» no se prueba como padre
    expect(await f.service.isBlocked('a@x.otro.co.uk')).toBe(false);
    const g = fakes();
    await g.service.add({ value: 'com.ve', kind: 'DOMAIN', reason: 'MANUAL' }, 'PERSON');
    expect(await g.service.isBlocked('a@acme.com.ve')).toBe(false);
  });

  it('list devuelve el valor completo y no expone el hash', async () => {
    const { service } = fakes();
    await service.add({ value: 'x@one.com', reason: 'MANUAL' }, 'PERSON');
    const [item] = await service.list();
    expect(item).not.toHaveProperty('valueHash');
    expect(item).toMatchObject({ kind: 'EMAIL', reason: 'MANUAL', value: 'x@one.com' });
  });

  it('remove borra y audita; id inexistente da 404; plugin da 403 auditado', async () => {
    const { service, rows, audit } = fakes();
    const added = await service.add({ value: 'x@one.com', reason: 'MANUAL' }, 'PERSON');
    await expect(service.remove(added.id, 'plugin')).rejects.toThrow(ForbiddenException);
    expect(rows).toHaveLength(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'do_not_contact.remove_denied', actorType: 'AGENT' }));
    await service.remove(added.id, 'web');
    expect(rows).toHaveLength(0);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'do_not_contact.removed', actorType: 'PERSON' }));
    await expect(service.remove('nope', 'web')).rejects.toThrow(NotFoundException);
  });

  it('carrera P2002: relee la fila existente y no audita', async () => {
    const { service, audit, rows, setRace } = fakes();
    // findUnique devuelve null la primera vez; otro proceso crea la fila antes del create.
    setRace({ id: 'other', kind: 'DOMAIN', valueHash: sha('acme.com'), value: 'acme.com', reason: 'MANUAL', note: null, createdBy: 'PERSON', createdAt: new Date() });
    const res = await service.add({ value: 'acme.com', kind: 'DOMAIN', reason: 'MANUAL' }, 'PERSON');
    expect(res.id).toBe('other');
    expect(rows).toHaveLength(1);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('isBlocked: www y mayúsculas en el dominio; @dominio en add; sin forma de email bloquea', async () => {
    const { service } = fakes();
    await service.add({ value: '@WWW.Two.com', reason: 'MANUAL' }, 'PERSON');
    expect(await service.isBlocked('a@WWW.TWO.com')).toBe(true);
    expect(await service.isBlocked('a@other.com')).toBe(false);
    expect(await service.isBlocked('sin-arroba')).toBe(true);
    expect(await service.isBlocked('')).toBe(true);
    expect(await service.isBlocked('Nombre <a@other.com>')).toBe(false);
    expect(await service.isBlocked('Nombre <a@two.com>')).toBe(true);
    expect(await service.isBlocked(' mailto:A@Two.com. ')).toBe(true);
  });

  it('remove: P2025 en el delete se traduce en 404', async () => {
    const { service, prisma } = fakes();
    prisma.doNotContact.findUnique.mockResolvedValueOnce({ id: 'gone', kind: 'EMAIL', reason: 'MANUAL' });
    await expect(service.remove('gone', 'web')).rejects.toThrow(NotFoundException);
  });

  it('add() interno valida la forma: un valor que no es email ni dominio se rechaza sin escribir', async () => {
    const { service, prisma } = fakes();
    await expect(service.add({ value: 'no es un email', kind: 'EMAIL', reason: 'MANUAL' }, 'SYSTEM')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.add({ value: 'a@b', reason: 'UNSUBSCRIBE' }, 'SYSTEM')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.add({ value: 'a@b.com', kind: 'DOMAIN', reason: 'MANUAL' }, 'SYSTEM')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.doNotContact.create).not.toHaveBeenCalled();
  });
});
