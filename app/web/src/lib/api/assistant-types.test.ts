import { describe, expect, it } from "vitest"
import { createSseParser, readStoredSessionId, writeStoredSessionId } from "./assistant-types"

describe("createSseParser", () => {
  it("parsea eventos aunque lleguen partidos entre chunks", () => {
    const parse = createSseParser()
    expect(parse('event: text\ndata: {"type":"text","delta":"Ho')).toEqual([])
    expect(parse('la"}\n\nevent: done\ndata: {"type":"done"}\n\n')).toEqual([
      { type: "text", delta: "Hola" },
      { type: "done" },
    ])
  })

  it("ignora bloques sin data o con JSON roto", () => {
    const parse = createSseParser()
    expect(parse(": ping\n\ndata: {roto\n\n")).toEqual([])
  })
})

describe("almacenamiento del id de sesión", () => {
  it("es tolerante a fallos del storage", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied")
      },
      setItem: () => {
        throw new Error("denied")
      },
      removeItem: () => {
        throw new Error("denied")
      },
    } as unknown as Storage
    expect(readStoredSessionId(broken)).toBeNull()
    expect(() => writeStoredSessionId(broken, "x")).not.toThrow()
  })

  it("guarda, lee y borra", () => {
    const map = new Map<string, string>()
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    } as unknown as Storage
    writeStoredSessionId(storage, "abc")
    expect(readStoredSessionId(storage)).toBe("abc")
    writeStoredSessionId(storage, null)
    expect(readStoredSessionId(storage)).toBeNull()
  })
})
