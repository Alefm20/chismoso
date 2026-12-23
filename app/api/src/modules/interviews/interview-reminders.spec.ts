import { describe, expect, it } from 'vitest';
import { dueReminders, type ReminderCandidate } from './interview-reminders.js';

const H = 3_600_000;
const start = new Date('2026-12-10T10:00:00Z');
const row = (over: Partial<ReminderCandidate> = {}): ReminderCandidate => ({
  id: 'i1',
  status: 'SCHEDULED',
  startsAt: start,
  createdAt: new Date(start.getTime() - 72 * H),
  reminder24hSentAt: null,
  reminder1hSentAt: null,
  ...over,
});
const at = (msBefore: number) => new Date(start.getTime() - msBefore);

describe('dueReminders (AC5)', () => {
  it('antes de las 24 h no hay nada', () => {
    expect(dueReminders(row(), at(25 * H))).toEqual([]);
  });
  it('a las 24 h toca el de 24 h; a la 1 h el de 1 h', () => {
    expect(dueReminders(row(), at(24 * H))).toEqual(['24h']);
    expect(dueReminders(row(), at(23.9 * H))).toEqual(['24h']);
    expect(dueReminders(row(), at(1 * H))).toEqual(['1h']);
  });
  it('una sola vez: lo ya enviado no se repite', () => {
    expect(dueReminders(row({ reminder24hSentAt: new Date() }), at(23.9 * H))).toEqual([]);
    expect(dueReminders(row({ reminder1hSentAt: new Date() }), at(0.5 * H))).toEqual([]);
  });
  it('solo SCHEDULED', () => {
    expect(dueReminders(row({ status: 'DONE' }), at(0.5 * H))).toEqual([]);
    expect(dueReminders(row({ status: 'CANCELLED' }), at(24 * H))).toEqual([]);
  });
  it('no recuerda las ya pasadas', () => {
    expect(dueReminders(row(), new Date(start.getTime() + 1))).toEqual([]);
  });
  it('si se saltó la de 24 h (creada con menos margen) no se envía tarde', () => {
    expect(dueReminders(row({ createdAt: at(10 * H) }), at(9 * H))).toEqual([]);
    expect(dueReminders(row({ createdAt: at(10 * H) }), at(0.9 * H))).toEqual(['1h']);
  });
  it('si el worker llegó muy tarde a las 24 h (pasada la gracia) tampoco', () => {
    expect(dueReminders(row(), at(20 * H))).toEqual([]);
  });
});
