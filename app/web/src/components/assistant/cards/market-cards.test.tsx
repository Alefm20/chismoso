import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PermissionsProvider } from "@/components/ds/permissions/permissions";
import { BlockRenderer } from "./block-renderer";
import { priceMove } from "./market-blocks";

afterEach(cleanup);

const ID = "11111111-1111-4111-8111-111111111111";
const ALL = ["competidores.ver", "catalogo.ver", "ofertas.ver"];
const show = (kind: string, data: Record<string, unknown>, permissions = ALL) =>
  render(
    <PermissionsProvider permissions={permissions}>
      <ul>
        <BlockRenderer block={{ kind, data }} />
      </ul>
    </PermissionsProvider>,
  );
const body = () => document.body.textContent!.replace(/\u00a0/g, " ");

const competitor = { id: ID, name: "Solar Habana", website: "https://www.solar.example/tienda", province: "La Habana", sells: ["Inversores"], brands: ["Deye"], offers: 12, health: "ROTO", lastReadAt: "2026-12-20T12:00:00.000Z", archived: false };
const product = { id: ID, sku: "INV-5", name: "Inversor 5 kW", stock: "12", archived: false, model: { brand: "Deye", model: "SUN-5K", type: "Energía", category: "Inversores", comparable: "5000 W" } };
const point = (date: string, amount: string, currency = "USD", amountUsd: string | null = amount) => ({ date, amount, currency, amountUsd });
const price = (...prices: unknown[]) => ({
  offer: { id: ID, title: "Inversor Deye 5 kW", competitor: { id: ID, name: "Solar Habana" }, channel: "Web", confidence: "DUDOSO", available: false, lastSeenAt: "2026-12-22T12:00:00.000Z" },
  total: prices.length,
  prices,
});

describe("competencia", () => {
  it("enseña sus datos, el sitio al que lleva su web y el paso a su ficha", () => {
    show("competitor", competitor);
    expect(body()).toContain("Solar Habana");
    expect(body()).toContain("No se puede leer");
    expect(body()).toContain("20 dic 2026");
    const web = screen.getByRole("link", { name: /solar\.example/ });
    expect(web.getAttribute("href")).toBe("https://www.solar.example/tienda");
    expect(screen.getByRole("link", { name: /Ver la competencia/ }).getAttribute("href")).toBe(`/competitors/${ID}`);
  });

  it("lo que viene de fuera es texto, y una dirección rara no se enlaza", () => {
    show("competitor", { ...competitor, name: "<img src=x onerror=alert(1)> [clic](https://malo.example)", website: "javascript:alert(1)" });
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(body()).toContain("<img src=x");
  });
});

describe("producto", () => {
  it("enseña SKU, existencias y marca y modelo", () => {
    show("product", product);
    for (const t of ["INV-5", "12", "Deye SUN-5K", "Energía › Inversores", "5000 W"]) expect(body()).toContain(t);
    expect(screen.getByRole("link", { name: /Ver el producto/ }).getAttribute("href")).toBe(`/products/${ID}`);
  });

  it("sin marca y modelo lo dice", () => {
    show("product", { ...product, model: null });
    expect(body()).toContain("no se puede comparar con el mercado");
  });
});

describe("cambio de precio", () => {
  it("compara el vigente con el anterior y avisa si es dudosa o ya no está", () => {
    show("price-change", price(point("2026-11-01", "900"), point("2026-12-01", "1000"), point("2026-12-20", "950")));
    for (const t of ["950.00 USD", "1,000.00 USD", "Baja un 5 %", "Dudoso", "Agotada o retirada", "Solar Habana"]) expect(body()).toContain(t);
    expect(screen.getByRole("link").getAttribute("href")).toBe(`/offers?offer=${ID}`);
  });

  it("con un solo precio no hay cambio, y sin tasa lo dice", () => {
    show("price-change", price(point("2026-12-20", "42000", "CUP", null)));
    expect(body()).toContain("aún no hay cambio");
    expect(body()).toContain("Sin tasa");
  });

  it("si cambió de moneda no inventa un porcentaje", () => {
    show("price-change", price(point("2026-12-01", "100"), point("2026-12-20", "42000", "CUP", "100")));
    expect(body()).toContain("Cambió de moneda");
    expect(body()).not.toContain("%");
  });

  it("dirección y porcentaje, sin dividir entre cero", () => {
    expect(priceMove(point("a", "100"), point("b", "110"))).toEqual({ direction: "up", percent: 10 });
    expect(priceMove(point("a", "0"), point("b", "110"))).toEqual({ direction: "up", percent: null });
    expect(priceMove(point("a", "100.00"), point("b", "100"))).toEqual({ direction: "same", percent: 0 });
  });
});

it("sin permiso para la pantalla no hay enlace a ella", () => {
  show("product", product, []);
  expect(body()).toContain("Inversor 5 kW");
  expect(screen.queryByRole("link")).toBeNull();
});

it("con datos que no se entienden no se pinta nada", () => {
  for (const [kind, data] of [
    ["competitor", { ...competitor, id: "../settings" }],
    ["product", { ...product, name: 3 }],
    ["price-change", price()],
    ["price-change", price(point("2026-12-20", "mil"))],
    ["price-change", price(point("2026-12-20", "10", "<b>"))],
  ] as const) {
    show(kind, data as Record<string, unknown>);
    expect(document.querySelector("li")).toBeNull();
    cleanup();
  }
});
