// Reglas que comparten el alta y la importación de tasas. Cada par se guarda en un
// solo sentido, porque la conversión prefiere siempre la tasa directa: una sola
// CUP→USD antigua taparía todas las USD→CUP posteriores.
export type RuleError = [code: string, message: string];

/** El CUP siempre es el destino: 1/420 con 4 decimales ya se desvía un 0,8 %. */
export function cupOriginError(from: string, to: string): RuleError | null {
  if (from !== 'CUP') return null;
  return ['FX_CUP_ORIGIN', `El CUP no puede ser la moneda de origen: carga ${to}→CUP, cuántos CUP vale 1 ${to}`];
}

export function oppositeError(seriesKey: string, from: string, to: string): RuleError {
  return ['FX_OPPOSITE_DIRECTION', `La serie ${seriesKey} guarda este par como ${to}→${from}: carga la tasa en ese sentido, no ${from}→${to}`];
}
