// B5 · AC4: generador propio de .ics (RFC 5545), sin dependencias.
// Siempre METHOD:PUBLISH y sin ORGANIZER: es un archivo, no una invitación.
export interface IcsInterview {
  id: string;
  startsAt: Date;
  durationMin: number;
  type: 'VIDEO' | 'PHONE' | 'ONSITE' | 'OTHER';
  status: 'SCHEDULED' | 'DONE' | 'CANCELLED';
  icsSequence: number;
  meetingUrl?: string | null;
  address?: string | null;
  interviewerName?: string | null;
  interviewerRole?: string | null;
  round?: string | null;
}

export interface IcsContext {
  companyName: string;
  jobTitle?: string | null;
}

const TYPE_LABEL: Record<IcsInterview['type'], string> = {
  VIDEO: 'Videollamada',
  PHONE: 'Teléfono',
  ONSITE: 'Presencial',
  OTHER: 'Otro',
};

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

// Plegado a 75 octetos UTF-8 por línea (la continuación empieza con un
// espacio, que cuenta); nunca parte un carácter multibyte.
export function foldIcsLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > limit) {
      out.push(current);
      current = ' ';
      bytes = 1;
      limit = 75;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n');
}

export function formatIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function slugAscii(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'empresa';
}

export function icsFilename(companyName: string, startsAt: Date): string {
  return `entrevista-${slugAscii(companyName)}-${startsAt.toISOString().slice(0, 10)}.ics`;
}

const oneLine = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();

// DTSTAMP es la hora de generación (UTC), no la de última edición.
export function buildInterviewIcs(interview: IcsInterview, ctx: IcsContext, now: Date = new Date()): string {
  const summary = ['Entrevista', ctx.companyName, ctx.jobTitle].filter(Boolean).join(' · ');
  const location = interview.type === 'ONSITE' ? interview.address : interview.meetingUrl;
  const cancelled = interview.status === 'CANCELLED';

  const description: string[] = [`Tipo: ${TYPE_LABEL[interview.type]}`];
  if (interview.round) description.push(`Ronda: ${oneLine(interview.round)}`);
  const who = [interview.interviewerName, interview.interviewerRole].filter(Boolean).map((v) => oneLine(v!));
  if (who.length) description.push(`Con: ${who.join(', ')}`);
  if (interview.meetingUrl) description.push(`Enlace: ${oneLine(interview.meetingUrl)}`);
  if (interview.address) description.push(`Dirección: ${oneLine(interview.address)}`);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FindWork//Agenda de entrevistas//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:interview-${interview.id}@findwork`,
    `DTSTAMP:${formatIcsUtc(now)}`,
    `SEQUENCE:${interview.icsSequence}`,
    `DTSTART:${formatIcsUtc(interview.startsAt)}`,
    `DURATION:PT${interview.durationMin}M`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
  ];
  if (location) lines.push(`LOCATION:${escapeIcsText(oneLine(location))}`);
  if (interview.meetingUrl) lines.push(`URL:${oneLine(interview.meetingUrl)}`);
  lines.push(`DESCRIPTION:${escapeIcsText(description.join('\n'))}`);
  if (!cancelled) {
    for (const minutes of [60, 1440]) {
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeIcsText(summary)}`,
        `TRIGGER:-PT${minutes}M`,
        'END:VALARM',
      );
    }
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
