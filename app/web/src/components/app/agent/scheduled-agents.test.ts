import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { SCHEDULED_KINDS } from "@/lib/api/autonomy-types"
import { AGENT_TYPES, scheduleText, typesFor } from "./scheduled-agents"

const api = readFileSync(join(__dirname, "../../../../../api/src/modules/goals/scheduled-agents.ts"), "utf8")

describe("agentes programados", () => {
  it.each(SCHEDULED_KINDS)("%s pide los mismos permisos y la misma hora que en la API", (kind) => {
    const line = new RegExp(`${kind}: \\{ label: '([^']+)', needs: \\[([^\\]]+)\\], schedule: \\{ hour: (\\d+)`).exec(api)!
    const { label, needs, schedule } = AGENT_TYPES[kind]
    expect([label, needs, schedule.hour]).toEqual([line[1], [...line[2].matchAll(/'([^']+)'/g)].map((m) => m[1]), Number(line[3])])
  })
  it("dice los días y la hora, y qué tipos permite un rol", () => {
    expect(scheduleText({ hour: 8, weekdays: [1, 5] })).toBe("lunes, viernes a las 08:00 (hora de Cuba)")
    expect(typesFor((p) => p === "estudio.ver" || p === "ofertas.ver").allowed).toEqual(["INFORME_SEMANAL"])
  })
})
