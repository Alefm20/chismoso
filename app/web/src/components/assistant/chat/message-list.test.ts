import { describe, expect, it } from "vitest";
import type { ChatItem } from "../state/stream";
import { awaitingText, followKey, groupTools } from "./message-list";

const tool = (id: string, done = true): ChatItem => ({ kind: "tool", id, name: "knowledge_context", done, isError: false });
const user: ChatItem = { kind: "user", id: "u", content: "hola" };
const said = (content: string): ChatItem => ({ kind: "assistant", id: `a-${content}`, content });

describe("lista de mensajes", () => {
  it("junta las herramientas seguidas en un bloque y respeta el orden", () => {
    const rows = groupTools([user, tool("t1"), tool("t2"), said("x"), tool("t3")]);
    expect(rows.map((r) => r.kind)).toEqual(["user", "tools", "assistant", "tools"]);
    expect(rows[1].kind === "tools" && rows[1].tools.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(rows[3].kind === "tools" && rows[3].tools.map((t) => t.id)).toEqual(["t3"]);
  });

  it("espera texto si lo último es la persona, una herramienta o una respuesta vacía", () => {
    expect(awaitingText([])).toBe(true);
    expect(awaitingText([user])).toBe(true);
    expect(awaitingText([user, tool("t", false)])).toBe(true);
    expect(awaitingText([user, said("")])).toBe(true);
    expect(awaitingText([user, said("hola")])).toBe(false);
  });

  it("followKey cambia con mensajes nuevos y texto que llega, no al tocar una tarjeta", () => {
    const card: ChatItem = { kind: "knowledge", id: "k", items: [{ id: "n", type: "Goal", label: "x", status: "PENDING", known: false }] };
    const base = [user, card, said("Hola")];
    // Tarjeta actualizada: array nuevo, misma clave.
    const patched = [user, { ...card, items: [{ ...card.items[0], status: "CONFIRMED", known: true }] }, said("Hola")] as ChatItem[];
    expect(followKey(patched)).toBe(followKey(base));
    expect(followKey([...base, user])).not.toBe(followKey(base));
    expect(followKey([user, card, said("Hola, ¿qué tal?")])).not.toBe(followKey(base));
  });
});
