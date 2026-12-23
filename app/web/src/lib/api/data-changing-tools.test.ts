import { describe, expect, it, vi } from "vitest";
import { announceDataChange, DATA_CHANGING_TOOLS, onDataChange } from "./data-changing-tools";

// Al terminar el turno, si alguna de estas tools salió bien, se refresca la pantalla
// (assistant-provider.tsx) para que el cambio del chat aparezca sin recargar.
describe("DATA_CHANGING_TOOLS", () => {
  it("no refrescan las de solo lectura ni las que proponen (esas refrescan al confirmar la tarjeta)", () => {
    for (const t of ["system_health", "knowledge_context", "propose_knowledge", "propose_plan", "get_plan_status", "propose_cancel_plan", "propose_match", "update_competitor", "trigger_collection", "trigger_store_sync", "save_market_report", "propose_archive_offer", "propose_offer_update", "propose_knowledge_update", "list_archived_offers"]) {
      expect(DATA_CHANGING_TOOLS.has(t), t).toBe(false);
    }
  });

  it("refrescan las que guardan sin tarjeta", () => {
    expect([...DATA_CHANGING_TOOLS]).toEqual(["save_recipe_draft", "test_recipe"]);
  });
});

it("avisa a quien escucha y deja de hacerlo al soltarlo", () => {
  const listener = vi.fn();
  const stop = onDataChange(listener);
  announceDataChange();
  stop();
  announceDataChange();
  expect(listener).toHaveBeenCalledTimes(1);
});
