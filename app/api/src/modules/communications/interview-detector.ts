import { ownText } from './unsubscribe-detector.js';
import { zonedInstant, zonedParts } from './zoned-day.js';

// B5-S2 · REQ-069 AC6. Detecta, sin IA y sin dependencias, si un correo entrante
// propone una entrevista: palabra de entrevista (ES/EN) + fecha reconocible. El
// texto es DATO (RULE-009): solo se compara con expresiones cerradas y se extraen
// campos; nada se ejecuta. Falsos negativos aceptados; la persona siempre confirma.

export type InterviewDetectionType = 'VIDEO' | 'PHONE' | 'ONSITE' | 'OTHER';
export type InterviewConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface InterviewDetection {
  matched: boolean;
  confidence: InterviewConfidence | null;
  startsAt: Date | null;
  timeZone: string | null;
  durationMin: number | null;
  type: InterviewDetectionType | null;
  meetingUrl: string | null;
  address: string | null;
  evidence: string | null;
}

const NONE: InterviewDetection = {
  matched: false,
  confidence: null,
  startsAt: null,
  timeZone: null,
  durationMin: null,
  type: null,
  meetingUrl: null,
  address: null,
  evidence: null,
};

const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const KEYWORD = /\b(entrevista\w*|videoentrevista|interview\w*|phone screen\w*|screening call|technical screen)\b/;
// Boletines y correos masivos: no son una cita personal.
const NEWSLETTER = /(darse de baja|date de baja|cancelar (la )?suscripcion|unsubscribe|view in (your )?browser|ver en (el )?navegador|newsletter|boletin|webinar|manage (your )?preferences)/;

const MONTHS: Record<string, number> = {
  enero: 1, ene: 1, january: 1, jan: 1,
  febrero: 2, feb: 2, february: 2,
  marzo: 3, mar: 3, march: 3,
  abril: 4, abr: 4, april: 4, apr: 4,
  mayo: 5, may: 5,
  junio: 6, jun: 6, june: 6,
  julio: 7, jul: 7, july: 7,
  agosto: 8, ago: 8, august: 8, aug: 8,
  septiembre: 9, setiembre: 9, sep: 9, sept: 9, september: 9,
  octubre: 10, oct: 10, october: 10,
  noviembre: 11, nov: 11, november: 11,
  diciembre: 12, dic: 12, december: 12, dec: 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const WEEKDAYS: Record<string, number> = {
  domingo: 0, sunday: 0, lunes: 1, monday: 1, martes: 2, tuesday: 2, miercoles: 3, wednesday: 3,
  jueves: 4, thursday: 4, viernes: 5, friday: 5, sabado: 6, saturday: 6,
};
const WEEKDAY_RE = Object.keys(WEEKDAYS).join('|');

interface DateHit {
  index: number;
  length: number;
  y: number | null;
  m: number;
  d: number;
  explicit: boolean; // día y mes (o ISO/numérica); false = solo día de la semana
}

function findDate(t: string, now: Date, tz: string): DateHit | null {
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (m) return { index: m.index, length: m[0].length, y: +m[1], m: +m[2], d: +m[3], explicit: true };
  m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(t);
  if (m) {
    let d = +m[1];
    let mo = +m[2];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return { index: m.index, length: m[0].length, y, m: mo, d, explicit: true };
  }
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|o)?\\s+(?:de\\s+|of\\s+)?(${MONTH_RE})\\b\\.?(?:,?\\s+(?:de\\s+)?(\\d{4}))?`).exec(t);
  if (m) return { index: m.index, length: m[0].length, y: m[3] ? +m[3] : null, m: MONTHS[m[2]], d: +m[1], explicit: true };
  m = new RegExp(`\\b(${MONTH_RE})\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`).exec(t);
  if (m) return { index: m.index, length: m[0].length, y: m[3] ? +m[3] : null, m: MONTHS[m[1]], d: +m[2], explicit: true };
  m = new RegExp(`\\b(${WEEKDAY_RE})\\b`).exec(t);
  if (m) {
    const today = zonedParts(now, tz);
    let delta = (WEEKDAYS[m[1]] - today.weekday + 7) % 7;
    if (delta === 0) delta = 7;
    const target = new Date(Date.UTC(today.y, today.m - 1, today.d + delta));
    return { index: m.index, length: m[0].length, y: target.getUTCFullYear(), m: target.getUTCMonth() + 1, d: target.getUTCDate(), explicit: false };
  }
  return null;
}

interface TimeHit {
  h: number;
  mi: number;
  index: number;
  length: number;
}

// Solo horas del día con contexto («a las», «at», hh:mm, am/pm). Un número seguido de
// horas/min («durará 2 horas», «45 min») es una duración y se quita antes de llamar aquí.
function findTime(t: string): TimeHit | null {
  const hit = (m: RegExpExecArray, h: number, mi: number, ap?: string): TimeHit | null => {
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return h <= 23 && mi <= 59 ? { h, mi, index: m.index, length: m[0].length } : null;
  };
  let m = /\b(\d{1,2}):(\d{2})\s*(am|pm)?/.exec(t);
  if (m) return hit(m, +m[1], +m[2], m[3]);
  m = /\b(\d{1,2})\s*(am|pm)\b/.exec(t);
  if (m) return hit(m, +m[1], 0, m[2]);
  m = /\ba las (\d{1,2})(?:[.h:](\d{2}))?\s*(?:h|hs|horas)?\b/.exec(t);
  if (m) return hit(m, +m[1], m[2] ? +m[2] : 0);
  m = /\bat (\d{1,2})\b/.exec(t);
  if (m) return hit(m, +m[1], 0);
  return null;
}

// Duraciones y horarios que no son la hora de la cita se tapan con espacios (misma longitud).
const blank = (t: string, re: RegExp) => t.replace(re, (x) => ' '.repeat(x.length));
const WEEKDAY_ALT = 'lunes|martes|miercoles|jueves|viernes|sabado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday';
function maskNoise(t: string): string {
  let out = t;
  // «lunes a viernes 9:00-18:00», «Mon-Fri 9-5»: horario semanal (hasta fin de línea).
  out = blank(out, new RegExp(`\\b(?:${WEEKDAY_ALT})\\s*(?:a|al|-|–|to|through|thru)\\s*(?:${WEEKDAY_ALT})\\b[^\\n]*`, 'g'));
  out = blank(out, /\b(?:horario|office hours|business hours)\b[^\n]*/g);
  // Duraciones: «durará 2 horas», «1h de duración», «for 1 hour», «45 min».
  out = blank(out, /(?<!\ba las )(?<!\bat )\b\d+(?:[.,]\d+)?\s*(?:horas?|hours?|hrs?|minutos?|minutes?|mins?)\b/g);
  out = blank(out, /\b\d+(?:[.,]\d+)?\s*h\s+de\s+duracion\b/g);
  out = blank(out, /\b(?:durar\w*|dura|duracion|durante|lasts?|for)\s*:?\s*(?:de\s+)?\d+(?:[.,]\d+)?\s*h\b/g);
  return out;
}

const VIDEO_HOSTS = /^(https?:\/\/[^\s<>"')]*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|gotomeeting\.com|around\.co|jitsi)[^\s<>"')]*)/i;

function findMeetingUrl(text: string): string | null {
  for (const raw of text.split(/\s+/)) {
    const u = VIDEO_HOSTS.exec(raw);
    if (u) return u[1].replace(/[.,;]+$/, '');
  }
  return null;
}

function findDuration(t: string): number | null {
  const ok = (n: number) => (n >= 5 && n <= 720 ? Math.round(n) : null);
  let m = /\b(\d{2,3})\s*(?:minutos|min|minutes)\b/.exec(t);
  if (m) return ok(+m[1]);
  m = /\b(\d+(?:[.,]\d+)?)\s*(?:h|horas?|hours?|hrs?)\s+de\s+duracion\b/.exec(t);
  if (!m) m = /\b(?:durar\w*|dura|duracion(?:\s+de)?|lasts?|for)\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:h|horas?|hours?|hrs?)\b/.exec(t);
  return m ? ok(parseFloat(m[1].replace(',', '.')) * 60) : null;
}

// Abreviaturas → zona IANA (las ambiguas se resuelven a la más habitual).
const ZONE_ABBR: Record<string, string> = {
  CET: 'Europe/Madrid', CEST: 'Europe/Madrid', WET: 'Europe/Lisbon', WEST: 'Europe/Lisbon',
  GMT: 'Europe/London', BST: 'Europe/London', UTC: 'UTC',
  EST: 'America/New_York', EDT: 'America/New_York', CST: 'America/Chicago', CDT: 'America/Chicago',
  MST: 'America/Denver', MDT: 'America/Denver', PST: 'America/Los_Angeles', PDT: 'America/Los_Angeles',
  VET: 'America/Caracas',
};
const ZONE_PHRASES: [RegExp, string][] = [
  [/hora (?:de )?(?:madrid|peninsular|espana)/, 'Europe/Madrid'],
  [/hora (?:de )?canarias/, 'Atlantic/Canary'],
  [/hora (?:de )?caracas/, 'America/Caracas'],
  [/hora (?:de )?(?:la )?ciudad de mexico/, 'America/Mexico_City'],
  [/hora (?:de )?bogota/, 'America/Bogota'],
  [/hora (?:de )?buenos aires/, 'America/Argentina/Buenos_Aires'],
];

// tz = zona reconocida; unknown = hay un indicador de zona que no sabemos interpretar.
function findZone(plain: string, text: string, date: DateHit, time: TimeHit | null): { tz: string | null; unknown: boolean } {
  for (const [re, tz] of ZONE_PHRASES) if (re.test(text)) return { tz, unknown: false };
  const from = Math.max(0, Math.min(date.index, time?.index ?? date.index) - 5);
  const to = Math.max(date.index + date.length, time ? time.index + time.length : 0) + 30;
  const window = plain.slice(from, to);
  const m = /\b(GMT|UTC)\s*([+-])\s*(\d{1,2})(?::?00)?\b/.exec(window);
  if (m) {
    const n = +m[3];
    if (n === 0) return { tz: 'UTC', unknown: false };
    // Etc/GMT+n es UTC-n (signo invertido); rango válido -14..+12.
    const valid = m[2] === '+' ? n <= 14 : n <= 12;
    return valid ? { tz: `Etc/GMT${m[2] === '+' ? '-' : '+'}${n}`, unknown: false } : { tz: null, unknown: true };
  }
  const known = new RegExp(`\\b(${Object.keys(ZONE_ABBR).join('|')})\\b`).exec(window);
  if (known) return { tz: ZONE_ABBR[known[1]], unknown: false };
  // Mayúsculas terminadas en T pegadas a la hora (JST, IST, AEST…): zona que no conocemos.
  const tail = time ? plain.slice(time.index + time.length, time.index + time.length + 12) : '';
  if (/^\s*\(?[A-Z]{2,4}T\b/.test(tail)) return { tz: null, unknown: true };
  return { tz: null, unknown: false };
}

export function detectInterview(
  subject: string,
  body: string,
  opts: { now?: Date; timeZone?: string } = {},
): InterviewDetection {
  const now = opts.now ?? new Date();
  const tz = opts.timeZone ?? 'Europe/Madrid';
  const own = ownText(body ?? '');
  const original = `${subject ?? ''}\n${own}`.trim();
  if (!original) return NONE;
  const text = norm(original);
  if (NEWSLETTER.test(text)) return NONE;
  const kw = KEYWORD.exec(text);
  if (!kw) return NONE;

  const masked = maskNoise(text);
  const date = findDate(masked, now, tz);
  if (!date) return NONE;
  const rest = masked.slice(0, date.index) + ' '.repeat(date.length) + masked.slice(date.index + date.length);
  const time = findTime(rest);
  // Zona: la indicada junto a la fecha/hora; si no hay indicador, la de por defecto.
  const plain = original.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const zone = findZone(plain, text, date, time);
  const zoneTz = zone.tz ?? tz;
  // «el martes» sin hora es demasiado ambiguo para proponer.
  if (!date.explicit && !time) return NONE;

  // Sin año: el próximo que caiga hoy o después.
  let y = date.y;
  if (y === null) {
    const today = zonedParts(now, tz);
    y = today.y;
    const dayEnd = zonedInstant(y, date.m, date.d + 1, 0, 0, zoneTz);
    if (dayEnd.getTime() <= now.getTime()) y += 1;
  }
  const dayEnd = zonedInstant(y, date.m, date.d + 1, 0, 0, zoneTz);
  if (dayEnd.getTime() <= now.getTime()) return NONE; // ya pasó
  const startsAt = time ? zonedInstant(y, date.m, date.d, time.h, time.mi, zoneTz) : null;
  if (startsAt && startsAt.getTime() <= now.getTime()) return NONE;

  const meetingUrl = findMeetingUrl(original);
  let type: InterviewDetectionType | null = null;
  if (meetingUrl || /videollamada|video ?call|video interview|videoentrevista|google meet|zoom|teams/.test(text)) type = 'VIDEO';
  else if (/llamada telefonica|te llamaremos|te llamare|phone (call|screen|interview)|we will call|we'll call/.test(text)) type = 'PHONE';
  else if (/presencial|en nuestras oficinas|on-?site|in person|in-person|at our office/.test(text)) type = 'ONSITE';

  const durationMin = findDuration(text);
  const addr = /(?:direccion|address|ubicacion|location)\s*:\s*([^\n]{3,200})/i.exec(original.normalize('NFD').replace(/[̀-ͯ]/g, ''));
  const address = addr ? addr[1].trim() : null;

  let score = 0;
  if (time) score++;
  if (type || address) score++;
  if (new RegExp(KEYWORD).test(norm(subject ?? ''))) score++;
  if (!date.explicit) score--;
  const confidence: InterviewConfidence = !time || zone.unknown ? 'LOW' : score >= 3 ? 'HIGH' : score >= 2 ? 'MEDIUM' : 'LOW';

  const line = own.split('\n').find((l) => KEYWORD.test(norm(l))) ?? original;
  const evidence = line.replace(/\s+/g, ' ').trim().slice(0, 300);

  return { matched: true, confidence, startsAt, timeZone: zoneTz, durationMin, type, meetingUrl, address, evidence };
}
