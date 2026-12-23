// Decimales como texto, sin pasar nunca por number. Forma canónica: "-1234.56" (punto
// decimal, sin miles ni ceros de sobra). Traído de Error500; aquí lo ambiguo se rechaza.

/** es-CU: punto decimal y coma de miles. */
export const LOCALE = "es-CU"

const CANONICAL = /^-?\d+(\.\d+)?$/

export function isDecimalString(value: string): boolean {
  return CANONICAL.test(value)
}

export type DecimalProblem = "vacio" | "ambiguo" | "negativo" | "decimales" | "largo" | "invalido"
export type ParsedDecimal = { value: string; problem: null } | { value: null; problem: DecimalProblem }

const PLAIN = /^(\d*)(?:[.,](\d+))?$/
const GROUPED = /^[1-9]\d{0,2}([ .,])\d{3}(?:\1\d{3})*(?:([.,])(\d+))?$/
/** Tres cifras tras un solo separador: ¿miles o decimales? El mismo criterio que la API en la importación. */
const AMBIGUOUS = /^[1-9]\d{0,2}[.,]\d{3}$/

function canonical(int: string, frac: string): string {
  const i = int.replace(/^0+(?=\d)/, "") || "0"
  const f = frac.replace(/0+$/, "")
  return f ? `${i}.${f}` : i
}

/**
 * Lee lo que escribe una persona («1234,56», «1.234,56», «1,234.56», «1 234») y lo devuelve
 * canónico, o dice por qué no vale. «1.234» puede ser miles o decimales: no se adivina.
 * Tampoco se redondea: con más de `maxFraction` decimales, no vale.
 */
export function parseDecimal(
  input: string,
  { maxFraction = 2, maxInteger = 14, allowNegative = false }: { maxFraction?: number; maxInteger?: number; allowNegative?: boolean } = {},
): ParsedDecimal {
  const fail = (problem: DecimalProblem): ParsedDecimal => ({ value: null, problem })
  let s = input.trim().replace(/\s/g, " ")
  if (s === "") return fail("vacio")
  const negative = /^[-−]/.test(s)
  if (negative) s = s.slice(1)
  let int: string
  let frac: string
  const plain = PLAIN.exec(s)
  if (plain && s !== "") {
    ;[, int, frac = ""] = plain
  } else {
    const grouped = GROUPED.exec(s)
    if (!grouped || grouped[1] === grouped[2]) return fail("invalido")
    frac = grouped[3] ?? ""
    int = (grouped[2] ? s.slice(0, s.lastIndexOf(grouped[2])) : s).split(grouped[1]).join("")
  }
  if (negative && !allowNegative) return fail("negativo")
  if (AMBIGUOUS.test(s)) return fail("ambiguo")
  const body = canonical(int, frac)
  const [i, f = ""] = body.split(".")
  if (f.length > maxFraction) return fail("decimales")
  if (i.length > maxInteger) return fail("largo")
  return { value: negative && body !== "0" ? `-${body}` : body, problem: null }
}

/** Qué decirle a la persona, con la salida cuando la hay. */
export function decimalProblemText(problem: DecimalProblem, input: string, maxFraction = 2): string {
  switch (problem) {
    case "vacio":
      return "Escribe una cantidad."
    case "ambiguo": {
      const s = input.trim()
      const [int, frac] = s.split(/[.,]/)
      const decimals = maxFraction > 3 ? `o ${int}.${frac}0 si son decimales.` : `o déjalo en ${maxFraction} decimales.`
      return `«${s}» se puede leer de dos maneras. Escribe ${int}${frac} si son miles, ${decimals}`
    }
    case "negativo":
      return "No puede ser una cantidad negativa."
    case "decimales":
      return maxFraction === 0 ? "Escríbelo sin decimales." : `Como mucho, ${maxFraction} decimales.`
    case "largo":
      return "La cantidad es demasiado grande."
    case "invalido":
      return "Escribe solo un número, como 1234.56."
  }
}

/** Compara dos decimales en texto: -1, 0 o 1. */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const read = (v: string) => {
    if (!isDecimalString(v)) throw new Error(`Decimal no válido: ${v}`)
    const body = canonical(...(v.replace("-", "").split(".").concat("").slice(0, 2) as [string, string]))
    return { body, negative: v.startsWith("-") && body !== "0" }
  }
  const x = read(a)
  const y = read(b)
  if (x.negative !== y.negative) return x.negative ? -1 : 1
  if (x.body === y.body) return 0
  const [xi, xf = ""] = x.body.split(".")
  const [yi, yf = ""] = y.body.split(".")
  const larger = xi.length !== yi.length ? xi.length > yi.length : xi !== yi ? xi > yi : xf > yf
  return larger !== x.negative ? 1 : -1
}

const NEXT_DIGIT: Record<string, string> = { "0": "1", "1": "2", "2": "3", "3": "4", "4": "5", "5": "6", "6": "7", "7": "8", "8": "9" }

/** Redondea (la mitad se aleja de cero, como Intl) y pone separadores, todo en texto. */
export function formatDecimalManually(
  value: string,
  minFraction: number,
  maxFraction: number,
  { group = ",", decimal = "." }: { group?: string; decimal?: string } = {},
): string {
  if (!isDecimalString(value)) throw new Error(`Decimal no válido: ${value}`)
  const negative = value.startsWith("-")
  const [int, frac = ""] = (negative ? value.slice(1) : value).split(".")
  let digits = int + frac.padEnd(maxFraction, "0").slice(0, maxFraction)
  if ((frac[maxFraction] ?? "0") >= "5") {
    const arr = digits.split("")
    let i = arr.length - 1
    while (i >= 0 && arr[i] === "9") arr[i--] = "0"
    if (i < 0) arr.unshift("1")
    else arr[i] = NEXT_DIGIT[arr[i]]
    digits = arr.join("")
  }
  let intPart = digits.slice(0, digits.length - maxFraction) || "0"
  let fracPart = digits.slice(digits.length - maxFraction)
  while (fracPart.length > minFraction && fracPart.endsWith("0")) fracPart = fracPart.slice(0, -1)
  intPart = intPart.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, group)
  return `${negative && /[1-9]/.test(digits) ? "-" : ""}${intPart}${fracPart ? decimal + fracPart : ""}`
}

/** Los navegadores antiguos convertirían el texto a number: ahí se compone a mano. */
export const INTL_FORMATS_STRINGS = (() => {
  try {
    return new Intl.NumberFormat("en", { useGrouping: false, maximumFractionDigits: 2 }).format("90071992547409931.01" as unknown as number) === "90071992547409931.01"
  } catch {
    return false
  }
})()

/** Formatea un decimal en texto con un Intl.NumberFormat, sin perder precisión. */
export function formatDecimalWith(fmt: Intl.NumberFormat, value: string, useIntl = INTL_FORMATS_STRINGS): string {
  // Intl v3 acepta texto; los tipos de TypeScript todavía no.
  if (useIntl) return fmt.format(value as unknown as number)
  const o = fmt.resolvedOptions()
  const parts = fmt.formatToParts(1234.5)
  const symbol = (type: string, fallback: string) => parts.find((p) => p.type === type)?.value ?? fallback
  const body = formatDecimalManually(value.replace(/^-/, ""), o.minimumFractionDigits ?? 0, o.maximumFractionDigits ?? 2, { group: symbol("group", ","), decimal: symbol("decimal", ".") })
  // El 1 solo da la plantilla (símbolo y signo); la cifra se sustituye.
  return fmt
    .formatToParts(value.startsWith("-") ? -1 : 1)
    .map((p) => (p.type === "integer" ? body : ["decimal", "fraction", "group"].includes(p.type) ? "" : p.value))
    .join("")
}
