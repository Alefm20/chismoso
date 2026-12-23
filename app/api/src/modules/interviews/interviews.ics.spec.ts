import { describe, expect, it } from 'vitest';
import {
  buildInterviewIcs,
  escapeIcsText,
  foldIcsLine,
  icsFilename,
  slugAscii,
  type IcsInterview,
} from './interviews.ics.js';

const base: IcsInterview = {
  id: '11111111-2222-4333-8444-555555555555',
  startsAt: new Date('2026-12-03T09:30:00.000Z'),
  durationMin: 45,
  type: 'VIDEO',
  status: 'SCHEDULED',
  icsSequence: 2,
  meetingUrl: 'https://meet.example.com/abc',
  interviewerName: 'Ana Pérez',
  interviewerRole: 'Tech lead',
  round: 'Técnica',
};

const unfold = (ics: string) => ics.replace(/\r\n /g, '');

describe('buildInterviewIcs (RFC 5545)', () => {
  it('genera un VCALENDAR PUBLISH sin ORGANIZER con los campos de AC4', () => {
    const ics = buildInterviewIcs(base, { companyName: 'Acme, S.L.', jobTitle: 'Backend Engineer' });
    const text = unfold(ics);
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(text).toContain('METHOD:PUBLISH');
    expect(text).not.toContain('ORGANIZER');
    expect(text).toContain(`UID:interview-${base.id}@findwork`);
    expect(text).toContain('SEQUENCE:2');
    expect(text).toContain('DTSTART:20261203T093000Z');
    expect(text).toContain('DURATION:PT45M');
    expect(text).toContain('SUMMARY:Entrevista · Acme\\, S.L. · Backend Engineer');
    expect(text).toContain('LOCATION:https://meet.example.com/abc');
    expect(text).toContain('URL:https://meet.example.com/abc');
    expect(text).toContain('STATUS:CONFIRMED');
    expect(text).toContain('TRIGGER:-PT60M');
    expect(text).toContain('TRIGGER:-PT1440M');
    expect(text.match(/BEGIN:VALARM/g)).toHaveLength(2);
    expect(text).not.toContain('VTIMEZONE');
  });

  it('usa CRLF en todas las líneas y ninguna pasa de 75 octetos', () => {
    const ics = buildInterviewIcs(
      { ...base, interviewerName: 'Ñandú '.repeat(40), round: 'x'.repeat(200) },
      { companyName: 'Acme', jobTitle: 'Ingeniería · Año ñ '.repeat(10) },
    );
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    for (const line of ics.split('\r\n').slice(0, -1)) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }
    // El plegado no corrompe: al desplegar vuelve el texto íntegro.
    expect(unfold(ics)).toContain('Ñandú Ñandú');
  });

  it('cancelada: STATUS:CANCELLED, mismo UID, SEQUENCE dado y sin alarmas', () => {
    const ics = buildInterviewIcs({ ...base, status: 'CANCELLED', icsSequence: 3 }, { companyName: 'Acme' });
    expect(ics).toContain('STATUS:CANCELLED');
    expect(ics).toContain(`UID:interview-${base.id}@findwork`);
    expect(ics).toContain('SEQUENCE:3');
    expect(ics).not.toContain('VALARM');
    expect(unfold(ics)).toContain('SUMMARY:Entrevista · Acme\r\n');
  });

  it('presencial usa la dirección como LOCATION y no emite URL sin enlace', () => {
    const ics = buildInterviewIcs(
      { ...base, type: 'ONSITE', meetingUrl: null, address: 'Calle Mayor 1; 3º, Madrid' },
      { companyName: 'Acme' },
    );
    expect(ics).toContain('LOCATION:Calle Mayor 1\\; 3º\\, Madrid');
    expect(ics).not.toContain('\r\nURL:');
  });

  it('DTSTAMP es la hora de generación, no updatedAt', () => {
    const now = new Date('2027-01-02T03:04:05.000Z');
    const ics = buildInterviewIcs(base, { companyName: 'Acme' }, now);
    expect(ics).toContain('DTSTAMP:20270102T030405Z');
  });

  it('no filtra el email del entrevistador ni las notas', () => {
    const ics = buildInterviewIcs(
      { ...base, interviewerEmail: 'ana@acme.test', notes: 'secreto' } as IcsInterview,
      { companyName: 'Acme' },
    );
    expect(ics).not.toContain('ana@acme.test');
    expect(ics).not.toContain('secreto');
  });
});

describe('helpers del .ics', () => {
  it('escapa barra, punto y coma, coma y saltos de línea', () => {
    expect(escapeIcsText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
  });

  it('plega sin partir caracteres multibyte', () => {
    const folded = foldIcsLine('X:' + 'é'.repeat(100));
    for (const line of folded.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe('X:' + 'é'.repeat(100));
  });

  it('slug ASCII y nombre de archivo', () => {
    expect(slugAscii('Ñandú & Cía., S.A.')).toBe('nandu-cia-s-a');
    expect(icsFilename('Acme Ibérica', new Date('2026-12-03T23:30:00Z'))).toBe('entrevista-acme-iberica-2026-12-03.ics');
  });
});
