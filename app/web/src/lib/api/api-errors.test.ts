import { describe, expect, it } from "vitest"
import { ApiError, unwrap } from "./client"
import { errorBodyMessage, REASON_TEXT } from "./api-errors"

const res = (status: number) => ({ status, statusText: "Err" }) as Response

describe("errores de la API en español", () => {
  it("la parada de emergencia se explica con su motivo", () => {
    const msg = errorBodyMessage({ statusCode: 403, reason: "kill_switch", message: "the emergency stop is active" })
    expect(msg).toBe(REASON_TEXT.kill_switch)
  })

  it("sin motivo conocido usa el mensaje de la API", () => {
    expect(errorBodyMessage({ message: "algo" })).toBe("algo")
    expect(errorBodyMessage({ reason: "desconocido", message: "x" })).toBe("x")
    expect(errorBodyMessage({ message: ["a", "b"] })).toBe("a, b")
    expect(errorBodyMessage(null)).toBeNull()
  })

  it("unwrap lanza ApiError con el texto del motivo, el estado y el motivo", () => {
    try {
      unwrap({ error: { reason: "kill_switch", message: "the emergency stop is active" }, response: res(503) })
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      const e = err as ApiError
      expect(e.status).toBe(503)
      expect(e.reason).toBe("kill_switch")
      expect(e.message).toBe(REASON_TEXT.kill_switch)
    }
  })
})
