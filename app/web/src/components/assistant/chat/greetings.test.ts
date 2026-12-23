import { describe, expect, it } from "vitest";
import { HEADLINES, pickHeadline, salutationFor } from "./greetings";

describe("saludos del chat", () => {
  it("saluda según la franja horaria", () => {
    expect([5, 6, 12, 13, 19, 20, 23, 0].map(salutationFor)).toEqual([
      "Buenas noches",
      "Buenos días",
      "Buenos días",
      "Buenas tardes",
      "Buenas tardes",
      "Buenas noches",
      "Buenas noches",
      "Buenas noches",
    ]);
  });

  it("elige un titular de la lista y nunca repite el anterior", () => {
    for (let i = 0; i < 50; i++) {
      const r = i / 50;
      for (const last of HEADLINES) {
        const h = pickHeadline(last, r);
        expect(HEADLINES).toContain(h);
        expect(h).not.toBe(last);
      }
    }
    expect(pickHeadline(null, 0.9999)).toBe(HEADLINES.at(-1));
    expect(pickHeadline("solo", 0.5, ["solo"])).toBe("solo");
  });
});
