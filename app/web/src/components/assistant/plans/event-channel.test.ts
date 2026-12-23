import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openEventChannel } from "./event-channel";

class FakeEventSource {
  static all: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, (e: Event) => void>();
  closed = false;
  constructor(public url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: (e: Event) => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.closed = true;
  }
}
const last = () => FakeEventSource.all.at(-1)!;
const opened = () => FakeEventSource.all.length;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let status = 200;
const probe = vi.fn(async () => status);
const onLost = vi.fn();
const onEvent = vi.fn();
const open = () => openEventChannel({ url: "/x", types: ["a"], onEvent, probe, onLost, baseMs: 1000, maxMs: 8000 });
/** Se cae y devuelve cuánto tarda en volver a abrirse. */
async function fall() {
  const before = opened();
  last().onerror?.();
  await wait(0);
  let ms = 0;
  while (opened() === before && ms < 20_000) {
    await wait(100);
    ms += 100;
  }
  return ms;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(1);
  vi.stubGlobal("EventSource", FakeEventSource);
  FakeEventSource.all = [];
  status = 200;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("canal de eventos", () => {
  it("si se cierra se reabre, cada vez más tarde y con un tope", async () => {
    open();
    expect([await fall(), await fall(), await fall(), await fall(), await fall()]).toEqual([1000, 2000, 4000, 8000, 8000]);
    expect(FakeEventSource.all.slice(0, -1).every((s) => s.closed)).toBe(true);
  });

  it("abrirse y cerrarse al momento no pone la espera a cero; recibir algo, sí", async () => {
    open();
    await fall();
    last().onopen?.();
    expect(await fall()).toBe(2000);
    last().onopen?.();
    last().listeners.get("a")?.(new Event("a"));
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(await fall()).toBe(1000);
  });

  it.each([401, 403, 404])("con %i deja de intentarlo", async (code) => {
    open();
    status = code;
    expect(await fall()).toBe(20_000);
    expect(opened()).toBe(1);
    expect(onLost).toHaveBeenCalledExactlyOnceWith(code);
  });

  it("cerrado a propósito no se reabre, tampoco si estaba preguntando o esperando", async () => {
    const close = open();
    last().onerror?.();
    close();
    await wait(30_000);
    expect(opened()).toBe(1);
    expect(onLost).not.toHaveBeenCalled();
  });
});
