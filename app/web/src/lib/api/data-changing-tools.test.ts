import { describe, expect, it } from "vitest";
import { DATA_CHANGING_TOOLS } from "./assistant-types";

// Al terminar el turno, si alguna de estas tools salió bien, se refresca la pantalla
// (assistant-provider.tsx) para que el cambio del chat aparezca sin recargar.
describe("DATA_CHANGING_TOOLS", () => {
  it("no refrescan las de solo lectura ni las propose_* (esas refrescan al confirmar la tarjeta)", () => {
    for (const t of ["system_health", "knowledge_context", "propose_knowledge", "propose_plan", "get_plan_status", "propose_cancel_plan"]) {
      expect(DATA_CHANGING_TOOLS.has(t), t).toBe(false);
    }
  });
});
