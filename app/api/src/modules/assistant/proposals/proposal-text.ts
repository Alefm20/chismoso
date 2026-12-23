// Texto de las propuestas: decimales que solo se pueden leer de una manera y las piezas
// del resumen que ve quien confirma.
import { z } from 'zod';

/** 1.234 puede ser mil doscientos treinta y cuatro o uno con 234 milésimas: hay que preguntarlo. */
const AMBIGUOUS = /^[1-9]\d{0,2}([.,]\d{3})+$/;
const DECIMAL = /^\d{1,14}(\.\d{1,4})?$/;

/** Decimal como texto, sin signo: hasta 14 enteros y 4 decimales, con punto y sin miles. */
export const decimalText = z.string().trim().superRefine((s, ctx) => {
  const problem = AMBIGUOUS.test(s)
    ? '«1.234» se puede leer de dos maneras: pregunta a la persona. Si son miles, 1234; si son decimales, 1.2340'
    : DECIMAL.test(s)
      ? null
      : 'escribe el número como texto, con punto decimal, sin separador de miles y con hasta 4 decimales: 420.5';
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

/** Exacto y sin ceros de más: 420, 416.50 o 1.2340. Nunca 3 decimales, que parecerían miles. */
export function plainDecimal(value: string): string {
  const [int, frac = ''] = value.split('.');
  const digits = frac.replace(/0+$/, '');
  return digits ? `${int}.${digits.padEnd(digits.length > 2 ? 4 : 2, '0')}` : int;
}

/** Partes del resumen en una línea; las vacías no salen. */
export const summaryOf = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');
