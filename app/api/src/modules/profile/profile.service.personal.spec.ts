import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { personalProfileSchema } from './personal-profile.js';
import { ProfileService } from './profile.service.js';

function setup() {
  const prisma = {
    candidateProfile: { findFirst: vi.fn().mockResolvedValue({ id: 'p-1' }), create: vi.fn() },
    personalProfile: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({ id: 'pp-1', ...personalProfileSchema.parse({ fullName: 'Ana' }), updatedAt: new Date() }),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  return { service: new ProfileService(prisma as never, audit as never, {} as never), prisma, audit };
}

describe('ProfileService.updatePersonal: solo la persona escribe', () => {
  it('el cliente plugin recibe 403 y no se escribe ni se audita nada', async () => {
    const { service, prisma, audit } = setup();
    await expect(service.updatePersonal(personalProfileSchema.parse({ fullName: 'Agente' }), 'plugin')).rejects.toThrow(ForbiddenException);
    expect(prisma.personalProfile.upsert).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('el cliente web guarda y audita', async () => {
    const { service, prisma, audit } = setup();
    await expect(service.updatePersonal(personalProfileSchema.parse({ fullName: 'Ana' }), 'web')).resolves.toMatchObject({ fullName: 'Ana' });
    expect(prisma.personalProfile.upsert).toHaveBeenCalledOnce();
    expect(audit.record).toHaveBeenCalledOnce();
  });
});
