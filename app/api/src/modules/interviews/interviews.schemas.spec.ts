import { describe, expect, it } from 'vitest';
import { createInterviewSchema, interviewWarnings, updateInterviewSchema } from './interviews.schemas.js';

const valid = {
  applicationId: '11111111-2222-4333-8444-555555555555',
  startsAt: '2026-12-03T09:30:00Z',
  timeZone: 'Europe/Madrid',
  type: 'VIDEO' as const,
};

describe('interviews schemas', () => {
  it('acepta una entrevista válida y pone 60 min por defecto', () => {
    const r = createInterviewSchema.parse(valid);
    expect(r.durationMin).toBe(60);
  });

  it('rechaza zona horaria no IANA, fecha sin zona, tipo y duración inválidos', () => {
    expect(createInterviewSchema.safeParse({ ...valid, timeZone: 'Mars/Base' }).success).toBe(false);
    expect(createInterviewSchema.safeParse({ ...valid, startsAt: '2026-12-03T09:30:00' }).success).toBe(false);
    expect(createInterviewSchema.safeParse({ ...valid, type: 'ZOOM' }).success).toBe(false);
    expect(createInterviewSchema.safeParse({ ...valid, durationMin: 0 }).success).toBe(false);
    expect(createInterviewSchema.safeParse({ ...valid, meetingUrl: 'no-url' }).success).toBe(false);
  });

  it('update exige al menos un campo', () => {
    expect(updateInterviewSchema.safeParse({}).success).toBe(false);
    expect(updateInterviewSchema.safeParse({ round: 'RRHH' }).success).toBe(true);
  });

  it('avisa si falta enlace (VIDEO) o dirección (ONSITE) pero no para PHONE/OTHER', () => {
    expect(interviewWarnings({ type: 'VIDEO' })).toEqual(['MISSING_MEETING_URL']);
    expect(interviewWarnings({ type: 'ONSITE' })).toEqual(['MISSING_ADDRESS']);
    expect(interviewWarnings({ type: 'PHONE' })).toEqual([]);
    expect(interviewWarnings({ type: 'VIDEO', meetingUrl: 'https://x.test' })).toEqual([]);
  });
});
