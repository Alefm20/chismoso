import { z } from 'zod';

// Ficha del CV: lo que tiene que estar claro antes de generar una versión. La
// rellena el asistente preguntando; la API no genera mientras quede algo.
export const RESUME_SECTIONS = [
  'contact',
  'profile',
  'experience',
  'education',
  'hardSkills',
  'softSkills',
  'projects',
  'languages',
  'certifications',
] as const;
export type ResumeSectionKey = (typeof RESUME_SECTIONS)[number];

const sectionState = z
  .object({
    status: z.enum(['done', 'none', 'omitted']),
    // Obligatorio con `none` y `omitted`: por qué no va.
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export const updateBriefSchema = z
  .object({
    // GENERAL: para la persona. JOB: para aplicar a un trabajo.
    purpose: z.enum(['GENERAL', 'JOB']).optional(),
    // Tipo de puesto, u oferta y empresa.
    target: z.string().trim().min(1).max(600).optional(),
    sections: z.partialRecord(z.enum(RESUME_SECTIONS), sectionState).optional(),
  })
  .strict();
export type UpdateBriefInput = z.infer<typeof updateBriefSchema>;

export interface ResumeBriefState {
  purpose: 'GENERAL' | 'JOB' | null;
  target: string | null;
  sections: Partial<Record<ResumeSectionKey, z.infer<typeof sectionState>>>;
}

// Cómo se rellena. Viaja con la ficha (y no en el prompt) para gastar tokens
// solo cuando se trabaja en un CV; pasará a la skill de CV.
export const BRIEF_GUIDE = [
  'Si no sabes para qué es el CV, pregunta: «¿Es para ti (un CV general) o para aplicar a un trabajo?». No preguntes lo que ya te dijeron.',
  'General: pregunta a qué tipo de puesto apunta. Trabajo: pide el enlace de la oferta o el nombre de la empresa; si no puedes leerlo, pide el texto o una captura adjunta.',
  'Revisa los 9 apartados (contacto, perfil, experiencia, formación, habilidades técnicas, habilidades personales, proyectos, idiomas, certificaciones) contra su CV, sus hechos y lo que ya dijo.',
  'UNA pregunta por mensaje, con una sugerencia concreta. «No tengo» vale: anótalo como none con motivo; si no conviene para este puesto, omitted con motivo.',
  'Anota cada apartado resuelto con update_resume_brief.',
  'Sugiere redacción clara, orientada a logros y sin faltas. Empresas, fechas, cifras y logros solo si la persona los da; nunca los inventes.',
  'Adáptalo al puesto, máximo 2 páginas. Antes de generar, resume el plan.',
];

export function pendingItems(brief: ResumeBriefState | null): string[] {
  const pending: string[] = [];
  if (!brief?.purpose) pending.push('purpose');
  if (!brief?.target) pending.push('target');
  for (const key of RESUME_SECTIONS) {
    const state = brief?.sections[key];
    const resolved = state && (state.status === 'done' || (key !== 'contact' && Boolean(state.note)));
    if (!resolved) pending.push(key);
  }
  return pending;
}
