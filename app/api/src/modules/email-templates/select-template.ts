import { DEFAULT_EMAIL_TEMPLATE, type EmailTemplateKey } from './email-templates.js';

export interface TemplateSelectionInput {
  jobTitle: string;
  companyName?: string;
  sector?: string;
}

const norm = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Orden = prioridad. Palabras clave sobre texto normalizado (sin tildes).
const RULES: { key: EmailTemplateKey; reason: string; words: RegExp }[] = [
  {
    key: 'executive',
    reason: 'Puesto directivo o sector financiero/consultoría: tono ejecutivo.',
    words: /\b(director|directora|directivo|ceo|cfo|coo|cto|vp|head of|gerente|banca|banco|bancario|finanzas|financier\w*|consultori\w*|consulting|inversion)\b/,
  },
  {
    key: 'tech',
    reason: 'Puesto o sector tecnológico (ingeniería/software/startup): plantilla tecnológica.',
    words: /\b(ingenier\w*|engineer\w*|software|developer|desarrollador\w*|dev|devops|programador\w*|data|datos|startup|saas|backend|frontend|fullstack|tecnolog\w*)\b/,
  },
  {
    key: 'creative',
    reason: 'Puesto creativo (diseño/marketing/producto): plantilla creativa.',
    words: /\b(diseno|disenador\w*|designer|design|ux|ui|marketing|creativ\w*|branding|contenidos|copywriter|product designer|publicidad)\b/,
  },
  {
    key: 'corporate',
    reason: 'Puesto administrativo o gran empresa: plantilla corporativa clásica.',
    words: /\b(administracion|administrativ\w*|administrator|contabilidad|contable|recursos humanos|rrhh|secretari\w*|corporativ\w*|multinacional|gran empresa|logistica|legal|juridic\w*)\b/,
  },
];

// El puesto manda sobre empresa/sector; si nada encaja, la minimalista.
export function selectTemplate(input: TemplateSelectionInput): { key: EmailTemplateKey; reason: string } {
  const sources = [input.jobTitle, [input.sector, input.companyName].filter(Boolean).join(' ')].map(norm);
  for (const src of sources) {
    for (const r of RULES) if (r.words.test(src)) return { key: r.key, reason: r.reason };
  }
  return { key: DEFAULT_EMAIL_TEMPLATE, reason: 'Sin señales claras del puesto o la empresa: plantilla minimalista por defecto.' };
}
