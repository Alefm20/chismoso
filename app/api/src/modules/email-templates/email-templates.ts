import { createHash } from 'node:crypto';

// Plantillas de correo profesional (B2). Funciones puras y deterministas: el
// HTML no se escribe libre, sale de texto aprobado + plantilla@versión. Solo
// tablas y CSS inline (los clientes de correo ignoran <style>/JS), ancho 600px,
// sin imágenes ni recursos externos ni tracking.
export const EMAIL_TEMPLATE_KEYS = ['executive', 'tech', 'corporate', 'creative', 'minimal'] as const;
export type EmailTemplateKey = (typeof EMAIL_TEMPLATE_KEYS)[number];
export const DEFAULT_EMAIL_TEMPLATE: EmailTemplateKey = 'minimal';

export interface EmailSignature {
  fullName: string;
  targetRole?: string;
  phone?: string;
  email?: string;
  linkedin?: string;
  portfolio?: string;
}

export interface EmailRenderContext {
  // Etiqueta del tipo de correo («Candidatura»); solo si hay oferta.
  label?: string;
  jobTitle?: string;
  companyName?: string;
  // Asunto real del borrador (la plantilla Corporativa lo muestra en su tabla).
  subject?: string;
}

export interface EmailRenderInput {
  // Párrafos del cuerpo aprobado (cada elemento = un párrafo), SIN la línea de baja.
  bodyText: string[];
  signature: EmailSignature;
  // Nombre corto del PDF adjunto; las 5 plantillas lo muestran con su diseño (no va en el cuerpo).
  attachmentName?: string;
  // Línea de baja aprobada: va al pie pequeño del HTML y al final del texto plano.
  unsubscribeLine?: string;
  context?: EmailRenderContext;
  lang?: 'es';
}

export interface EmailRenderOutput {
  html: string;
  text: string;
}

interface TemplateDef {
  label: string;
  version: number;
}

const SANS = 'Arial,Helvetica,sans-serif';
const SERIF = "Georgia,'Times New Roman',serif";
const HELV = 'Helvetica,Arial,sans-serif';
const TREB = "'Trebuchet MS',Verdana,sans-serif";
const MONO = "'Courier New',monospace";

// Cualquier cambio de aspecto debe subir `version` (la aprobación va ligada a ella) y
// RENDERER_VERSION si cambia el marcado.
const TEMPLATES: Record<EmailTemplateKey, TemplateDef> = {
  executive: { label: 'Ejecutiva', version: 2 },
  tech: { label: 'Tecnológica', version: 2 },
  corporate: { label: 'Corporativa clásica', version: 2 },
  creative: { label: 'Creativa', version: 2 },
  minimal: { label: 'Minimalista', version: 2 },
};

export function isEmailTemplateKey(v: unknown): v is EmailTemplateKey {
  return typeof v === 'string' && (EMAIL_TEMPLATE_KEYS as readonly string[]).includes(v);
}

export function listEmailTemplates() {
  return EMAIL_TEMPLATE_KEYS.map((key) => ({
    key,
    label: TEMPLATES[key].label,
    version: TEMPLATES[key].version,
    isDefault: key === DEFAULT_EMAIL_TEMPLATE,
  }));
}

export function emailTemplateVersion(key: EmailTemplateKey): number {
  return TEMPLATES[key].version;
}

// Sube con cualquier cambio del marcado de las plantillas.
export const RENDERER_VERSION = 2;

// Identidad estable de plantilla@versión + versión del renderizador.
export function emailTemplateHash(key: EmailTemplateKey): string {
  return createHash('sha256')
    .update(`r${RENDERER_VERSION}:${key}@${TEMPLATES[key].version}:${TEMPLATES[key].label}`)
    .digest('hex');
}

// Hash determinista del resultado exacto (html + texto): es lo que se aprueba.
export function renderedEmailHash(html: string, text: string): string {
  return createHash('sha256').update(html, 'utf8').update('\u0000').update(text, 'utf8').digest('hex');
}

const e = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SAFE_EMAIL = /^[^\s@,;<>"'()\\]+@[^\s@,;<>"'()\\]+\.[^\s@,;<>"'()\\]+$/;

// Solo http(s); sin esquema se asume https. Devuelve null si no es válido.
export function safeHttpUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v || /[\s<>"'\\]/.test(v)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const shown = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
const clean = (s: string | undefined) => (s ?? '').replace(/[\r\n\t]+/g, ' ').trim();

interface Contact {
  key: 'email' | 'phone' | 'linkedin' | 'portfolio';
  label: string;
  text: string;
  href?: string;
}

// Solo lo que hay: lo que falta se omite (nunca un placeholder).
function contactsOf(sig: EmailSignature): Contact[] {
  const out: Contact[] = [];
  const email = clean(sig.email);
  if (email) out.push({ key: 'email', label: 'Email', text: email, href: SAFE_EMAIL.test(email) ? `mailto:${email}` : undefined });
  const phone = clean(sig.phone);
  if (phone) out.push({ key: 'phone', label: 'Tel.', text: phone });
  for (const [key, label, raw] of [['linkedin', 'LinkedIn', sig.linkedin], ['portfolio', 'Portfolio', sig.portfolio]] as const) {
    const v = clean(raw);
    if (!v) continue;
    const url = safeHttpUrl(v);
    out.push(url ? { key, label, text: shown(url), href: url } : { key, label, text: v });
  }
  return out;
}

function paragraphs(bodyText: string[]): string[] {
  return bodyText.map((p) => p.replace(/\r\n?/g, '\n').trim()).filter(Boolean);
}

// Datos ya limpios que reciben las 5 maquetas.
interface View {
  paras: string[];
  name: string;
  role: string;
  contacts: Contact[];
  attachment: string;
  baja: string;
  label: string;
  jobTitle: string;
  company: string;
  subject: string;
}

const initialsOf = (name: string) => {
  const t = name.split(/\s+/).filter(Boolean);
  const first = Array.from(t[0] ?? '')[0] ?? '';
  const last = t.length > 1 ? (Array.from(t[t.length - 1])[0] ?? '') : '';
  return first + last;
};

// Bloques de tabla comunes (solo tablas y CSS inline; sin flex/grid).
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const gap = (h: number, bg?: string) =>
  `<tr><td height="${h}" style="height:${h}px;line-height:${h}px;font-size:0;${bg ? `background-color:${bg};` : ''}">&nbsp;</td></tr>`;
const row = (style: string, inner: string) => `<tr><td style="${style}">${inner}</td></tr>`;
const link = (c: Contact, color: string) =>
  c.href ? `<a href="${e(c.href)}" style="color:${color};text-decoration:underline;">${e(c.text)}</a>` : e(c.text);
const paras = (v: View, style: string) =>
  v.paras.map((p) => `<p style="${style}">${e(p).replace(/\n/g, '<br>')}</p>`).join('\n');
const joinDot = (items: string[]) => items.join(' &middot; ');

interface Shell {
  pageBg: string;
  cardBg: string;
  border?: string;
  radius?: number;
  pad?: string;
  font: string;
  preheader: string;
  lang: string;
  inner: string;
}

function shell(s: Shell): string {
  const card = `width:100%;max-width:600px;background-color:${s.cardBg};${s.border ? `border:${s.border};` : ''}${s.radius ? `border-radius:${s.radius}px;` : ''}`;
  return `<!DOCTYPE html>
<html lang="${s.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title></title>
</head>
<body style="margin:0;padding:0;background-color:${s.pageBg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${e(s.preheader)}</div>
<table ${TABLE} width="100%" style="background-color:${s.pageBg};"><tbody><tr><td align="center" style="padding:${s.pad ?? '24px 12px'};font-family:${s.font};">
<table ${TABLE} width="600" style="${card}"><tbody>
${s.inner}
</tbody></table>
</td></tr></tbody></table>
</body>
</html>
`;
}

// ── Ejecutiva ─────────────────────────────────────────────────────────────────
function renderExecutive(v: View, base: { preheader: string; lang: string }): string {
  const navy = '#1b2a4a';
  const gold = '#c9b27c';
  const kicker = [v.label, v.jobTitle, v.company].filter(Boolean);
  const contactLine = joinDot(v.contacts.map((c) => link(c, navy)));
  const inner = [
    row(
      `padding:36px 44px 30px;background-color:${navy};font-family:${SERIF};`,
      `<div style="font-size:26px;line-height:1.2;letter-spacing:0.5px;color:#ffffff;">${e(v.name)}</div>` +
        (v.role ? `<div style="padding-top:6px;font-family:${SANS};font-size:12px;letter-spacing:2.5px;text-transform:uppercase;color:${gold};">${e(v.role)}</div>` : ''),
    ),
    gap(3, gold),
    row(
      `padding:36px 44px 8px;font-family:${SERIF};color:#1f2430;`,
      (v.jobTitle || v.company
        ? `<div style="margin:0 0 18px 0;font-family:${SANS};font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#6b6f78;">${e(kicker.join(' · '))}</div>`
        : '') + paras(v, `margin:0 0 18px 0;font-size:16px;line-height:1.65;color:#1f2430;`),
    ),
    v.attachment
      ? row(
          'padding:24px 44px 0;',
          `<table ${TABLE} width="100%" style="background-color:#f5f3ee;"><tbody><tr><td style="padding:14px 16px;font-family:${SANS};font-size:13px;line-height:1.4;color:#1f2430;"><span style="color:#6b6f78;">Adjunto&nbsp;&nbsp;</span>${e(v.attachment)}</td></tr></tbody></table>`,
        )
      : '',
    row(
      'padding:32px 44px 0;',
      `<table ${TABLE} width="100%" style="border-top:1px solid #d9d4c7;"><tbody>` +
        row(`padding-top:20px;font-family:${SERIF};font-size:17px;line-height:1.3;color:${navy};`, e(v.name)) +
        (v.role ? row(`padding-top:4px;font-family:${SANS};font-size:12px;color:#6b6f78;`, e(v.role)) : '') +
        (contactLine ? row(`padding-top:10px;font-family:${SANS};font-size:12px;line-height:1.6;color:#1f2430;`, contactLine) : '') +
        `</tbody></table>`,
    ),
    v.baja
      ? gap(36) + row(`padding:16px 44px;background-color:#f5f3ee;font-family:${SANS};font-size:11px;line-height:1.5;color:#6b6f78;`, e(v.baja))
      : gap(28),
  ].join('\n');
  return shell({ ...base, pageBg: '#eceae4', cardBg: '#ffffff', pad: '28px 12px', font: SERIF, inner });
}

// ── Tecnológica ───────────────────────────────────────────────────────────────
function renderTech(v: View, base: { preheader: string; lang: string }): string {
  const teal = '#0f766e';
  const title = [v.jobTitle, v.company].filter(Boolean).join(' · ');
  const tag = v.label.toLowerCase();
  const cells = v.contacts.map((c) => ({ label: c.key === 'portfolio' ? 'Portfolio / GitHub' : c.key === 'phone' ? 'Teléfono' : c.label, html: link(c, teal) }));
  const gridRows: string[] = [];
  for (let i = 0; i < cells.length; i += 2) {
    const cell = (c?: (typeof cells)[number]) =>
      c
        ? `<td width="50%" valign="top" style="padding:0 24px 10px 0;font-family:${HELV};font-size:13px;line-height:1.4;color:#0f172a;"><div style="font-size:11px;color:#64748b;">${e(c.label)}</div>${c.html}</td>`
        : `<td width="50%" style="font-size:0;">&nbsp;</td>`;
    gridRows.push(`<tr>${cell(cells[i])}${cell(cells[i + 1])}</tr>`);
  }
  const inner = [
    row(
      'padding:28px 40px;border-bottom:1px solid #e2e8f0;',
      `<table ${TABLE} width="100%"><tbody><tr>` +
        `<td valign="middle"><table ${TABLE}><tbody><tr>` +
        `<td width="44" height="44" align="center" valign="middle" style="width:44px;height:44px;border-radius:10px;background-color:${teal};color:#ffffff;font-family:${HELV};font-size:16px;font-weight:bold;">${e(initialsOf(v.name).toUpperCase())}</td>` +
        `<td valign="middle" style="padding-left:14px;font-family:${HELV};"><div style="font-size:17px;line-height:1.3;font-weight:bold;color:#0f172a;">${e(v.name)}</div>` +
        (v.role ? `<div style="padding-top:2px;font-size:13px;color:#475569;">${e(v.role)}</div>` : '') +
        `</td></tr></tbody></table></td>` +
        (tag ? `<td align="right" valign="middle"><span style="font-family:${MONO};font-size:11px;color:${teal};background-color:#ccfbf1;padding:5px 9px;border-radius:6px;">${e(tag)}</span></td>` : '') +
        `</tr></tbody></table>`,
    ),
    row(
      `padding:32px 40px 0;font-family:${HELV};color:#0f172a;`,
      (title ? `<div style="margin:0 0 16px 0;font-size:20px;line-height:1.3;font-weight:bold;">${e(title)}</div>` : '') +
        paras(v, `margin:0 0 16px 0;font-size:15px;line-height:1.7;color:#1e293b;`),
    ),
    v.attachment
      ? row(
          'padding:12px 40px 0;',
          `<table ${TABLE} width="100%" style="border:1px solid #e2e8f0;border-radius:8px;"><tbody><tr><td style="padding:14px 16px;"><table ${TABLE}><tbody><tr>` +
            `<td width="36" height="36" align="center" valign="middle" style="width:36px;height:36px;border-radius:8px;background-color:#f1f5f9;font-family:${MONO};font-size:10px;font-weight:bold;color:${teal};">PDF</td>` +
            `<td valign="middle" style="padding-left:12px;font-family:${HELV};"><div style="font-size:13px;line-height:1.4;font-weight:bold;color:#0f172a;">${e(v.attachment)}</div><div style="padding-top:2px;font-size:12px;color:#64748b;">CV · adjunto</div></td>` +
            `</tr></tbody></table></td></tr></tbody></table>`,
        )
      : '',
    cells.length
      ? row('padding:20px 40px 0;', `<table ${TABLE} width="100%" style="border-top:1px solid #e2e8f0;"><tbody>${gap(20)}${gridRows.join('\n')}</tbody></table>`)
      : '',
    v.baja
      ? gap(12) + row(`padding:16px 40px;background-color:#f8fafc;font-family:${HELV};font-size:11px;line-height:1.5;color:#64748b;`, e(v.baja))
      : gap(20),
  ].join('\n');
  return shell({ ...base, pageBg: '#f1f5f9', cardBg: '#ffffff', radius: 10, pad: '28px 12px', font: HELV, inner });
}

// ── Corporativa clásica ───────────────────────────────────────────────────────
function renderCorporate(v: View, base: { preheader: string; lang: string }): string {
  const blue = '#1d4f91';
  const info: [string, string, boolean][] = [];
  if (v.subject) info.push(['Asunto', v.subject, true]);
  if (v.company) info.push(['Empresa', v.company, false]);
  if (v.attachment) info.push(['Adjunto', v.attachment, false]);
  const prefix: Record<Contact['key'], string> = { email: 'E.', phone: 'T.', linkedin: 'in.', portfolio: 'W.' };
  const inner = [
    row(
      `padding:22px 36px;border-bottom:4px solid ${blue};font-family:${SANS};`,
      `<table ${TABLE} width="100%"><tbody><tr><td valign="bottom" style="font-size:20px;line-height:1.3;font-weight:bold;color:${blue};">${e(v.name)}</td>` +
        (v.role ? `<td valign="bottom" align="right" style="font-size:12px;color:#555b63;">${e(v.role)}</td>` : '') +
        `</tr></tbody></table>`,
    ),
    info.length
      ? row(
          'padding:14px 36px;background-color:#f4f6f8;border-bottom:1px solid #cfd4da;',
          `<table ${TABLE} width="100%"><tbody>` +
            info
              .map(
                ([k, val, bold]) =>
                  `<tr><td width="90" valign="top" style="width:90px;padding:3px 12px 3px 0;font-family:${SANS};font-size:12px;color:#555b63;">${k}</td><td valign="top" style="padding:3px 0;font-family:${SANS};font-size:12px;${bold ? 'font-weight:bold;' : ''}color:#222222;">${e(val)}</td></tr>`,
              )
              .join('\n') +
            `</tbody></table>`,
        )
      : '',
    row(`padding:30px 36px 0;font-family:${SANS};color:#222222;`, paras(v, `margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#222222;`)),
    row(
      'padding:22px 36px 0;',
      `<table ${TABLE} width="100%"><tbody>` +
        row(`font-family:${SANS};font-size:13px;line-height:1.5;font-weight:bold;color:#222222;`, e(v.name)) +
        (v.role ? row(`font-family:${SANS};font-size:13px;line-height:1.5;color:#555b63;`, e(v.role)) : '') +
        (v.contacts.length
          ? `<tr><td style="padding:10px 0;"><table ${TABLE} width="100%"><tbody><tr><td height="1" style="height:1px;line-height:1px;font-size:0;background-color:#cfd4da;">&nbsp;</td></tr></tbody></table></td></tr>` +
            v.contacts.map((c) => row(`font-family:${SANS};font-size:13px;line-height:1.5;color:#222222;`, `${prefix[c.key]} ${link(c, blue)}`)).join('\n')
          : '') +
        `</tbody></table>`,
    ),
    v.baja
      ? gap(40) + row(`padding:14px 36px;background-color:${blue};font-family:${SANS};font-size:11px;line-height:1.5;color:#e3ebf6;`, e(v.baja))
      : gap(28),
  ].join('\n');
  return shell({ ...base, pageBg: '#e9ebee', cardBg: '#ffffff', border: '1px solid #cfd4da', pad: '28px 12px', font: SANS, inner });
}

// ── Creativa ──────────────────────────────────────────────────────────────────
function renderCreative(v: View, base: { preheader: string; lang: string }): string {
  const rust = '#b4441e';
  const ink = '#2b2320';
  const muted = '#7a6a60';
  const nameTokens = v.name.split(/\s+/).filter(Boolean);
  const nameLines = nameTokens.length > 1 ? [nameTokens[0], nameTokens.slice(1).join(' ')] : nameTokens;
  const stripe = `<table ${TABLE}><tbody><tr><td width="64" height="6" style="width:64px;height:6px;line-height:6px;font-size:0;background-color:${rust};">&nbsp;</td><td width="6" style="width:6px;font-size:0;">&nbsp;</td><td width="24" height="6" style="width:24px;height:6px;line-height:6px;font-size:0;background-color:#e8a33d;">&nbsp;</td><td width="6" style="width:6px;font-size:0;">&nbsp;</td><td width="10" height="6" style="width:10px;height:6px;line-height:6px;font-size:0;background-color:#2f6f73;">&nbsp;</td></tr></tbody></table>`;
  const second = joinDot(v.contacts.filter((c) => c.key !== 'email').map((c) => link(c, rust)));
  const email = v.contacts.find((c) => c.key === 'email');
  const inner = [
    row(
      'padding:40px 44px 28px;',
      `<table ${TABLE}><tbody><tr>` +
        `<td width="72" height="72" align="center" valign="middle" style="width:72px;height:72px;border-radius:36px;background-color:${rust};color:#fffaf4;font-family:${SERIF};font-size:30px;font-style:italic;">${e(initialsOf(v.name).toLowerCase())}</td>` +
        `<td valign="middle" style="padding-left:20px;"><div style="font-family:${SERIF};font-size:30px;line-height:1.1;color:${ink};">${nameLines.map(e).join('<br>')}</div>` +
        (v.role ? `<div style="padding-top:4px;font-family:${TREB};font-size:13px;color:${rust};">${e(v.role)}</div>` : '') +
        `</td></tr></tbody></table>`,
    ),
    row('padding:0 44px;', stripe),
    row(
      `padding:30px 44px 0;font-family:${TREB};color:${ink};`,
      (v.jobTitle ? `<div style="margin:0 0 16px 0;font-family:${SERIF};font-size:22px;line-height:1.3;font-style:italic;color:${ink};">Para el puesto de ${e(v.jobTitle)}</div>` : '') +
        paras(v, `margin:0 0 16px 0;font-size:15px;line-height:1.7;color:${ink};`),
    ),
    v.attachment
      ? row(
          'padding:12px 44px 0;',
          `<table ${TABLE} width="100%" style="background-color:#f3e4d4;border-radius:14px;"><tbody><tr><td style="padding:16px 18px;font-family:${TREB};font-size:13px;line-height:1.4;color:${ink};"><span style="color:${rust};">Adjunto&nbsp;&nbsp;</span>${e(v.attachment)}</td></tr></tbody></table>`,
        )
      : '',
    row(
      'padding:34px 44px 0;',
      `<table ${TABLE} width="100%"><tbody>` +
        row(`font-family:${SERIF};font-size:18px;line-height:1.3;font-style:italic;color:${ink};`, e(v.name)) +
        (email ? row(`padding-top:4px;font-family:${TREB};font-size:13px;color:${muted};`, link(email, muted)) : '') +
        (second ? row(`padding-top:4px;font-family:${TREB};font-size:13px;color:${muted};`, second) : '') +
        `</tbody></table>`,
    ),
    v.baja
      ? gap(36) + row(`padding:16px 44px;border-top:1px dashed #e3cdb8;font-family:${TREB};font-size:11px;line-height:1.5;color:${muted};`, e(v.baja))
      : gap(28),
  ].join('\n');
  return shell({ ...base, pageBg: '#f6efe6', cardBg: '#fffaf4', pad: '28px 12px', font: TREB, inner });
}

// ── Minimalista ───────────────────────────────────────────────────────────────
function renderMinimal(v: View, base: { preheader: string; lang: string }): string {
  const muted = '#6b6b6b';
  const head = [v.name, v.role].filter(Boolean).join(' — ');
  const others = v.contacts.filter((c) => c.key !== 'email');
  const email = v.contacts.find((c) => c.key === 'email');
  const inner = [
    row(
      `padding:56px 64px 0;font-family:${HELV};color:#111111;`,
      `<div style="font-size:11px;line-height:1.5;letter-spacing:3px;text-transform:uppercase;color:${muted};">${e(head)}</div>` +
        `<table ${TABLE} width="32" style="margin:20px 0 28px 0;"><tbody><tr><td width="32" height="1" style="width:32px;height:1px;line-height:1px;font-size:0;background-color:#111111;">&nbsp;</td></tr></tbody></table>` +
        paras(v, `margin:0 0 18px 0;font-size:15px;line-height:1.75;color:#111111;`),
    ),
    row(
      `padding:28px 64px 0;font-family:${HELV};font-size:14px;line-height:1.6;color:#111111;`,
      `<div style="font-weight:bold;">${e(v.name)}</div>` +
        (email ? `<div style="color:${muted};">${link(email, '#111111')}</div>` : '') +
        (others.length ? `<div style="color:${muted};">${joinDot(others.map((c) => link(c, '#111111')))}</div>` : ''),
    ),
    v.attachment ? row(`padding:24px 64px 0;font-family:${HELV};font-size:12px;line-height:1.5;color:${muted};`, `Adjunto: ${e(v.attachment)}`) : '',
    v.baja ? row(`padding:48px 64px 0;font-family:${HELV};font-size:11px;line-height:1.5;color:#8a8a8a;`, e(v.baja)) : '',
    gap(48),
  ].join('\n');
  return shell({ ...base, pageBg: '#ffffff', cardBg: '#ffffff', pad: '0', font: HELV, inner });
}

const RENDERERS: Record<EmailTemplateKey, (v: View, base: { preheader: string; lang: string }) => string> = {
  executive: renderExecutive,
  tech: renderTech,
  corporate: renderCorporate,
  creative: renderCreative,
  minimal: renderMinimal,
};

export function renderEmail(key: EmailTemplateKey, input: EmailRenderInput): EmailRenderOutput {
  const ctx = input.context ?? {};
  const view: View = {
    paras: paragraphs(input.bodyText),
    name: clean(input.signature.fullName),
    role: clean(input.signature.targetRole),
    contacts: contactsOf(input.signature),
    attachment: clean(input.attachmentName),
    baja: clean(input.unsubscribeLine),
    label: clean(ctx.label),
    jobTitle: clean(ctx.jobTitle),
    company: clean(ctx.companyName),
    subject: clean(ctx.subject),
  };
  const preheader = (view.paras[0] ?? '').replace(/\s+/g, ' ').slice(0, 120);
  const html = RENDERERS[key](view, { preheader, lang: input.lang ?? 'es' });

  const textSig = [view.name, view.role, ...view.contacts.map((c) => `${c.label}: ${c.text}`)].filter(Boolean);
  const text =
    [...view.paras, ...(view.attachment ? [`Adjunto: ${view.attachment}`] : []), textSig.join('\n'), ...(view.baja ? [view.baja] : [])].join('\n\n') + '\n';
  return { html, text };
}
