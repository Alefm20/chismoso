import { z } from 'zod';

// DEC-089. Tipos de acción que gobiernan las políticas de autonomía.
export const ACTION_TYPES = [
  'search',
  'enrich_company',
  'assess',
  'propose_companies',
  'create_company_target',
  'draft_outreach',
  'resume_version',
  'send',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const AUTONOMY_LEVELS = ['AUTONOMOUS', 'PREPARE', 'EXTERNAL'] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

export type AutonomyPolicies = Record<ActionType, AutonomyLevel>;

// Perfil «equilibrado» (DEC-089).
export const DEFAULT_POLICIES: AutonomyPolicies = {
  search: 'AUTONOMOUS',
  enrich_company: 'AUTONOMOUS',
  assess: 'AUTONOMOUS',
  propose_companies: 'AUTONOMOUS',
  create_company_target: 'PREPARE',
  draft_outreach: 'PREPARE',
  resume_version: 'PREPARE',
  send: 'EXTERNAL',
};

export const budgetsSchema = z.object({
  claudeRunsPerDay: z.number().int().min(0).max(200),
  tokensPerDay: z.number().int().min(0),
  draftsPerDay: z.number().int().min(0).max(500),
  searchesPerDay: z.number().int().min(0).max(1000),
});
export type Budgets = z.infer<typeof budgetsSchema>;

export const DEFAULT_BUDGETS: Budgets = {
  claudeRunsPerDay: 6,
  tokensPerDay: 200_000,
  draftsPerDay: 10,
  searchesPerDay: 20,
};

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// REQ-095 · DEC-092 (20 primeros contactos al día, 1 por dominio cada 3 días)
// y DEC-093 (zona de la persona, hoy America/Caracas, editable).
export const sendLimitsSchema = z.object({
  perDay: z.number().int().min(1).max(500),
  domainCooldownDays: z.number().int().min(0).max(60),
  unsubscribeLine: z.string().trim().min(1).max(500),
  timezone: z.string().trim().refine(isValidTimeZone, { message: 'unknown IANA time zone' }),
  // Zona del horario laboral del destinatario cuando no se conoce la suya (B1-S3).
  recipientDefaultTimezone: z.string().trim().refine(isValidTimeZone, { message: 'unknown IANA time zone' }),
});
export type SendLimits = z.infer<typeof sendLimitsSchema>;

export const DEFAULT_SEND_LIMITS: SendLimits = {
  perDay: 20,
  domainCooldownDays: 3,
  unsubscribeLine: 'Si no deseas recibir más correos míos, responde con la palabra BAJA y no volveré a escribirte.',
  timezone: 'America/Caracas',
  recipientDefaultTimezone: 'Europe/Madrid',
};

const policiesSchema = z
  .object(
    Object.fromEntries(ACTION_TYPES.map((a) => [a, z.enum(AUTONOMY_LEVELS)])) as Record<
      ActionType,
      z.ZodEnum<{ AUTONOMOUS: 'AUTONOMOUS'; PREPARE: 'PREPARE'; EXTERNAL: 'EXTERNAL' }>
    >,
  )
  .partial()
  // RULE-001: enviar al exterior siempre requiere aprobación humana.
  .refine((p) => p.send === undefined || p.send === 'EXTERNAL', {
    message: 'send must stay EXTERNAL (RULE-001)',
    path: ['send'],
  });

export const updateSystemSettingsSchema = z.object({
  autonomyPolicies: policiesSchema.optional(),
  budgets: budgetsSchema.partial().optional(),
  sendLimits: sendLimitsSchema.partial().optional(),
});
export type UpdateSystemSettingsInput = z.infer<typeof updateSystemSettingsSchema>;

export const killSwitchSchema = z.object({ enabled: z.boolean() });
export type KillSwitchInput = z.infer<typeof killSwitchSchema>;
