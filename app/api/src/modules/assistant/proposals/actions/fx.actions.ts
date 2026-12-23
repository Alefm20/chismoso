import { z } from 'zod';
import { isDay } from '../../../fx/exchange-rate.service.js';
import { dateRangeError } from '../../../fx/fx-rules.js';
import { FxService, type SavedRate } from '../../../fx/fx.service.js';
import { needApi, type ProposalAction, type ProposalActions } from './proposal-action.js';
import { decimalText, plainDecimal, summaryOf } from '../proposal-text.js';

const day = z.string().refine(isDay, 'fecha no válida: AAAA-MM-DD');
const pageUrl = z.string().trim().max(300).refine((s) => {
  if (!URL.canParse(s)) return false;
  const { protocol, username, password } = new URL(s);
  return /^https?:$/.test(protocol) && !username && !password;
}, 'dirección no válida: la de la página, con http o https').transform((s) => new URL(s).href);

const saveRateSchema = z
  .object({
    seriesKey: z.string().trim().min(1).max(50),
    /** Cuántos CUP vale 1 unidad. El CUP es siempre el destino: no se pide. */
    from: z.string().trim().regex(/^[A-Za-z]{3}$/, 'código de 3 letras, p. ej. USD').transform((s) => s.toUpperCase())
      .refine((s) => s !== 'CUP', 'el CUP es siempre el destino: di cuántos CUP vale 1 unidad de la otra moneda'),
    date: day,
    rate: decimalText.refine((s) => !/^[0.]+$/.test(s), 'la tasa debe ser mayor que 0'),
    /** Una tasa sale de la persona o de una página con su fecha; nunca de lo que recuerde el modelo. */
    source: z.discriminatedUnion('type', [
      z.object({ type: z.literal('persona') }).strict(),
      z.object({ type: z.literal('web'), url: pageUrl, date: day.refine((d) => !dateRangeError(d), 'fecha de la fuente fuera de rango') }).strict(),
    ]),
  })
  .strict();
type SaveRateParams = z.infer<typeof saveRateSchema>;

const previousSchema = z.object({ id: z.string(), rate: z.string(), date: z.string() });
/** Lo que se enseñó como tasa anterior. Sin él no se guarda nada. */
const preparedSchema = z.object({ previous: previousSchema.nullable() });

const input = ({ seriesKey, from, date, rate }: SaveRateParams) => ({ seriesKey, from, to: 'CUP', date, rate });
const pair = (from: string, rate: string) => `1 ${from} = ${plainDecimal(rate)} CUP`;

const saveRate: ProposalAction<SaveRateParams> = {
  permission: 'tasas.editar',
  schema: saveRateSchema,
  async prepare(params, ctx) {
    const api = needApi(ctx);
    const saved: SavedRate = await api.rehearse(() => api.service(FxService).saveRate(ctx.who.tenantId, input(params)));
    const { previous, seriesName, rate } = saved;
    return {
      summary: summaryOf(
        `${previous?.date === params.date ? 'Corregir la tasa de ese día' : 'Registrar una tasa nueva'}: ${pair(rate.from, rate.rate)}`,
        `Serie: ${seriesName} (${rate.seriesKey})`,
        `Fecha: ${rate.date}`,
        `Tasa anterior: ${previous ? `${pair(rate.from, previous.rate)}, del ${previous.date}` : 'ninguna'}`,
        params.source.type === 'web' ? `Fuente, según el asistente: ${params.source.url}, del ${params.source.date}` : 'Fuente: lo dijo la persona que la pide',
      ),
      risk: 'write',
      prepared: { previous },
    };
  },
  async execute(params, ctx, prepared) {
    const api = needApi(ctx);
    const { previous } = preparedSchema.parse(prepared);
    const action = previous?.date === params.date ? 'tasas.corregir' : 'tasas.crear';
    const { rate } = await api.write(action, 'exchange_rate', () => api.service(FxService).saveRate(ctx.who.tenantId, input(params), previous));
    return { rateId: rate.id };
  },
};

// Acciones de tasas de cambio que confirma la persona.
export const FX_ACTIONS = {
  // Registra la tasa de un día o corrige la que ya tiene (propose_rate).
  save_rate: saveRate,
} satisfies ProposalActions;
