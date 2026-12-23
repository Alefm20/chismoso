import { describe, expect, it } from "vitest";
import { DATA_CHANGING_TOOLS } from "./assistant-types";

// Al terminar el turno, si alguna de estas tools salió bien, se refresca la pantalla
// (assistant-provider.tsx) para que el cambio del chat aparezca sin recargar.
describe("DATA_CHANGING_TOOLS", () => {
  it("refrescan las tools del chat que crean o editan borradores y candidaturas", () => {
    for (const t of ["revise_email_draft", "prepare_outreach_email", "prepare_application", "preview_application_email"]) {
      expect(DATA_CHANGING_TOOLS.has(t), t).toBe(true);
    }
  });

  it("no refrescan las de solo lectura ni las propose_* (esas refrescan al confirmar la tarjeta)", () => {
    for (const t of [
      "list_communications",
      "get_email_draft",
      "choose_email_template",
      "propose_discard_email_draft",
      "propose_outreach_send",
      "propose_application_send",
    ]) {
      expect(DATA_CHANGING_TOOLS.has(t), t).toBe(false);
    }
  });
});
