import { describe, expect, it } from "vitest"
import { compareDecimal, decimalProblemText, formatDecimalManually, formatDecimalWith, parseDecimal } from "./decimal"
import { formatAmount, formatMoney, formatPrice, parseMoney } from "./money"

const value = (input: string, options?: Parameters<typeof parseDecimal>[1]) => parseDecimal(input, options).value
const problem = (input: string, options?: Parameters<typeof parseDecimal>[1]) => parseDecimal(input, options).problem

describe("parseDecimal", () => {
  it.each([
    ["1234,56", "1234.56"],
    ["1234.56", "1234.56"],
    ["1.234,56", "1234.56"],
    ["1,234.56", "1234.56"],
    ["1 234,56", "1234.56"],
    ["1\u00a0234\u202f567", "1234567"],
    ["1.234.567", "1234567"],
    ["1,234,567.8", "1234567.8"],
    [" 420 ", "420"],
    [",5", "0.5"],
    ["007", "7"],
    ["0,00", "0"],
    ["420,50", "420.5"],
  ])("«%s» es %s", (input, expected) => expect(value(input)).toBe(expected))

  it.each(["1.234", "1,234", "12.345", "999,999", " 1.234 "])("«%s» puede ser miles o decimales: no se adivina, ni con 4 decimales", (input) => {
    expect(problem(input)).toBe("ambiguo")
    expect(problem(input, { maxFraction: 4 })).toBe("ambiguo")
  })

  it("lo que solo se lee de una manera no es ambiguo", () => {
    expect(value("0.123", { maxFraction: 4 })).toBe("0.123")
    expect(value("1.2340", { maxFraction: 4 })).toBe("1.234")
    expect(value("1234,567", { maxFraction: 4 })).toBe("1234.567")
    expect(value("1,234.567", { maxFraction: 4 })).toBe("1234.567")
  })

  it.each(["abc", "1,2,3", "1.2.3,4.5", "1.234.56", "1,234,56", "12 5", "1 23", "1.234 567", "5.", ".", ",", "1e5", "0x10", "١٢", "300 y 5", "0.234.567", "--5", "NaN"])(
    "rechaza «%s»",
    (input) => expect(problem(input)).toBe("invalido"),
  )

  it("vacío, negativo, demasiados decimales y demasiado largo se distinguen", () => {
    expect(problem("  ")).toBe("vacio")
    expect(problem("-0,50")).toBe("negativo")
    expect(problem("−3")).toBe("negativo")
    expect(value("-0,50", { allowNegative: true })).toBe("-0.5")
    expect(value("-0", { allowNegative: true })).toBe("0")
    // No se redondea en silencio.
    expect(problem("1.23456")).toBe("decimales")
    expect(problem("123456789012345")).toBe("largo")
  })

  it("no pierde precisión", () => {
    expect(value("90071992547409,93")).toBe("90071992547409.93")
    expect(value("12345678901234,5678", { maxFraction: 4 })).toBe("12345678901234.5678")
  })

  it("el texto del ambiguo dice cómo escribir cada caso", () => {
    expect(decimalProblemText("ambiguo", "1,234", 4)).toBe("«1,234» se puede leer de dos maneras. Escribe 1234 si son miles, o 1.2340 si son decimales.")
    expect(decimalProblemText("ambiguo", "1.234", 2)).toBe("«1.234» se puede leer de dos maneras. Escribe 1234 si son miles, o déjalo en 2 decimales.")
  })
})

describe("compareDecimal", () => {
  it.each([
    ["10.01", "9.999", 1],
    ["-2", "-10", 1],
    ["0.10", "0.1", 0],
    ["420", "420.0000", 0],
    ["0420", "420", 0],
    ["-0", "0", 0],
    ["90071992547409931.01", "90071992547409931.02", -1],
  ] as const)("%s y %s: %s", (a, b, expected) => expect(compareDecimal(a, b)).toBe(expected))
})

describe("dinero", () => {
  it("se puede escribir con su moneda", () => {
    expect(parseMoney("1234,56 USD")).toEqual({ money: { amount: "1234.56", currency: "USD" }, problem: null })
    expect(parseMoney("usd 1.234,56")).toEqual({ money: { amount: "1234.56", currency: "USD" }, problem: null })
    expect(parseMoney("15", "CUP")).toEqual({ money: { amount: "15", currency: "CUP" }, problem: null })
  })

  it("sin moneda, con dos o ambiguo, no vale", () => {
    expect(parseMoney("15").problem).toBe("invalido")
    expect(parseMoney("USD 15 CUP").problem).toBe("invalido")
    expect(parseMoney("1.234 USD").problem).toBe("ambiguo")
  })

  it("se formatea sin pasar por number", () => {
    expect(formatMoney({ amount: "1234.56", currency: "USD" })).toBe("1,234.56\u00a0USD")
    expect(formatMoney({ amount: "90071992547409931.01", currency: "USD" })).toContain("90,071,992,547,409,931.01")
    expect(formatMoney({ amount: "10", currency: "MLC" })).toBe("10.00\u00a0MLC")
    // El símbolo «$» no diría si son CUP o USD.
    expect(formatMoney({ amount: "33300", currency: "CUP" })).toBe("33,300.00\u00a0CUP")
    expect(formatMoney({ amount: "0.2381", currency: "USD" }, 4)).toBe("0.2381\u00a0USD")
    expect(formatAmount("12345678901234.5678", 4)).toBe("12,345,678,901,234.5678")
    expect(() => formatMoney({ amount: "1,5", currency: "USD" })).toThrow()
  })
})

describe("formatPrice", () => {
  it.each([
    ["79.2857", "79.29"],
    ["1200.0000", "1,200.00"],
    ["0.0350", "0.0350"],
    ["0.5000", "0.50"],
    ["0.0004", "0.0004"],
  ])("%s USD se lee %s: por debajo de 1 no se pierden los decimales", (amount, text) => expect(formatPrice({ amount, currency: "USD" })).toBe(`${text}\u00a0USD`))
})

describe("navegadores que no formatean decimales en texto", () => {
  it.each([
    ["1234567.891", "1,234,567.89"],
    ["0.005", "0.01"],
    ["-999.995", "-1,000.00"],
    ["90071992547409931.01", "90,071,992,547,409,931.01"],
  ])("%s a mano es %s", (input, expected) => expect(formatDecimalManually(input, 2, 2)).toBe(expected))

  it.each([
    [{ style: "currency", currency: "USD" }, "1234.5"],
    [{ style: "currency", currency: "USD" }, "-0.005"],
    [{ minimumFractionDigits: 2, maximumFractionDigits: 2 }, "120.5"],
  ] as const)("%o %s da lo mismo de las dos formas", (options, input) => {
    const fmt = new Intl.NumberFormat("es-CU", options)
    expect(formatDecimalWith(fmt, input, false)).toBe(formatDecimalWith(fmt, input, true))
  })
})
