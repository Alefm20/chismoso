// Reglas de confianza de una oferta, configurables por empresa en
// tenant.settings.market.confidence. Se aplican al crear la oferta y la persona
// puede cambiar la confianza a mano.
// Orden: sin precio -> fuera de ±X % de la mediana -> fuente oficial -> por defecto.
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';

const D = Prisma.Decimal;
export type Confidence = 'CONFIRMADO' | 'RUMOR' | 'DUDOSO';

export const ConfidenceRulesSchema = z
  .object({
    /** Sin precio (a consultar) -> DUDOSO. */
    noPriceDubious: z.boolean().default(true),
    /** Precio fuera de ±outlierPct % de la mediana de su grupo -> DUDOSO; null desactiva. */
    outlierPct: z.number().min(1).max(500).nullable().default(40),
    /** Precios del grupo (otros vendedores) necesarios para aplicar la mediana. */
    minPeers: z.number().int().min(1).max(100).default(3),
    /** Fuente oficial -> CONFIRMADO: canales de estos tipos… */
    officialChannelTypes: z.array(z.enum(['COMPETIDOR', 'COMPRAVENTA', 'MANUAL', 'IMPORTACION'])).max(4).default(['COMPETIDOR']),
    /** …o enlaces de estos dominios (p. ej. la tienda del competidor). */
    officialDomains: z.array(z.string().trim().toLowerCase().min(3).max(120)).max(100).default([]),
    /** Si ninguna regla aplica. */
    defaultConfidence: z.enum(['CONFIRMADO', 'RUMOR', 'DUDOSO']).default('RUMOR'),
  })
  .strict();
export type ConfidenceRules = z.infer<typeof ConfidenceRulesSchema>;

export const MatchingRulesSchema = z
  .object({
    /** Sin uso: nada se empareja solo, confirma siempre una persona (REQ-107). Se conserva por el contrato de /offers/rules. */
    autoConfirmMin: z.number().min(0.5).max(1).nullable().default(0.95),
  })
  .strict();
export type MatchingRules = z.infer<typeof MatchingRulesSchema>;

export const MarketSettingsSchema = z.object({ confidence: ConfidenceRulesSchema.default(ConfidenceRulesSchema.parse({})), matching: MatchingRulesSchema.default(MatchingRulesSchema.parse({})) });
export type MarketSettings = z.infer<typeof MarketSettingsSchema>;

/** Ajustes de mercado desde tenant.settings (lo inválido cae a los valores por defecto). */
export function marketSettingsFrom(settings: unknown): MarketSettings {
  const market = (settings && typeof settings === 'object' ? (settings as Record<string, unknown>).market : undefined) ?? {};
  const raw = market && typeof market === 'object' ? (market as Record<string, unknown>) : {};
  const confidence = ConfidenceRulesSchema.safeParse(raw.confidence ?? {});
  const matching = MatchingRulesSchema.safeParse(raw.matching ?? {});
  return {
    confidence: confidence.success ? confidence.data : ConfidenceRulesSchema.parse({}),
    matching: matching.success ? matching.data : MatchingRulesSchema.parse({}),
  };
}

/** Mediana exacta (Decimal) de importes como texto. */
export function median(values: readonly string[]): string | null {
  if (values.length === 0) return null;
  const sorted = values.map((v) => new D(v)).sort((a, b) => a.comparedTo(b));
  const mid = Math.floor(sorted.length / 2);
  const m = sorted.length % 2 ? sorted[mid] : sorted[mid - 1].plus(sorted[mid]).div(2);
  return m.toDecimalPlaces(4, D.ROUND_HALF_UP).toFixed(4);
}

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export type ConfidenceInput = {
  /** Precio en USD de la observación; null = sin precio o sin tasa. */
  amountUsd: string | null;
  hasPrice: boolean;
  channelType?: string | null;
  url?: string | null;
  /** Precios en USD del mismo grupo (mismo producto, otros vendedores). */
  peersUsd: readonly string[];
};

export type ConfidenceResult = { confidence: Confidence; rule: 'sin_precio' | 'precio_compartido' | 'fuera_de_mediana' | 'fuente_oficial' | 'por_defecto'; median: string | null };

export function evaluateConfidence(input: ConfidenceInput, rules: ConfidenceRules): ConfidenceResult {
  if (!input.hasPrice && rules.noPriceDubious) return { confidence: 'DUDOSO', rule: 'sin_precio', median: null };
  const med = input.peersUsd.length >= rules.minPeers ? median(input.peersUsd) : null;
  if (rules.outlierPct !== null && med !== null && input.amountUsd !== null) {
    const m = new D(med);
    const band = m.times(rules.outlierPct).div(100);
    const v = new D(input.amountUsd);
    if (m.greaterThan(0) && (v.lessThan(m.minus(band)) || v.greaterThan(m.plus(band)))) return { confidence: 'DUDOSO', rule: 'fuera_de_mediana', median: med };
  }
  const host = hostOf(input.url);
  const officialHost = host !== null && rules.officialDomains.some((d) => host === d.replace(/^www\./, '') || host.endsWith(`.${d.replace(/^www\./, '')}`));
  const officialChannel = Boolean(input.channelType && (rules.officialChannelTypes as string[]).includes(input.channelType));
  if (officialHost || officialChannel) return { confidence: 'CONFIRMADO', rule: 'fuente_oficial', median: med };
  return { confidence: rules.defaultConfidence, rule: 'por_defecto', median: med };
}
