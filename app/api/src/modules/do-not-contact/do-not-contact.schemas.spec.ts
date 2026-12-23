import { describe, expect, it } from 'vitest';
import { addDoNotContactSchema } from './do-not-contact.schemas.js';

const ok = (b: object) => addDoNotContactSchema.safeParse({ reason: 'MANUAL', ...b }).success;

describe('addDoNotContactSchema', () => {
  it('acepta email, dominio, @dominio, mailto:, Nombre <x@y> y punto final', () => {
    expect(ok({ value: 'a@b.com' })).toBe(true);
    expect(ok({ value: 'b.com', kind: 'DOMAIN' })).toBe(true);
    expect(ok({ value: '@WWW.b.com' })).toBe(true);
    expect(ok({ value: 'mailto:a@b.com' })).toBe(true);
    expect(ok({ value: 'Ana Pérez <a@b.com>' })).toBe(true);
    expect(ok({ value: 'b.com.' })).toBe(true);
  });

  it('rechaza formas inválidas y contradicciones kind/valor', () => {
    expect(ok({ value: 'sin-forma' })).toBe(false);
    expect(ok({ value: 'a@b' })).toBe(false);
    expect(ok({ value: 'a b@c.com' })).toBe(false);
    expect(ok({ value: 'b.com', kind: 'EMAIL' })).toBe(false);
    expect(ok({ value: 'a@b.com', kind: 'DOMAIN' })).toBe(false);
    expect(ok({ value: 'a@@b.com' })).toBe(false);
  });

  it('la note admite emails (DEC-101)', () => {
    expect(ok({ value: 'a@b.com', note: 'contactar a otro@x.com' })).toBe(true);
    expect(ok({ value: 'acme.com', note: 'pidió parar' })).toBe(true);
  });
});
