import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { AmbientBackground, exitFrame } from "./ambient";

vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "dark" }) }));

afterEach(cleanup);

describe("AmbientBackground", () => {
  it("con el chat vacío monta las olas; sin WebGL2 (jsdom) no rompe ni deja canvas", () => {
    const { container } = render(<AmbientBackground visible />);
    expect(screen.getByTestId("ambient-waves")).toBeTruthy();
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });

  it("al dejar de estar visible se desmonta (no queda nada que pinte)", async () => {
    const { rerender } = render(<AmbientBackground visible />);
    rerender(<AmbientBackground visible={false} />);
    await waitFor(() => expect(screen.queryByTestId("ambient-waves")).toBeNull(), { timeout: 2000 });
  });

  it("oculto desde el principio no monta nada", () => {
    render(<AmbientBackground visible={false} />);
    expect(screen.queryByTestId("ambient-waves")).toBeNull();
  });

  it("la salida calma, hunde y funde las olas por fases", () => {
    const start = exitFrame(0, false);
    expect(start).toMatchObject({ amplitude: 2.5, height: 5.5, fogDepth: 15, opacity: 1, blur: 0 });
    // A los 300 ms ya están en calma, aún sin fundirse.
    const calm = exitFrame(300 / 900, false);
    expect(calm.amplitude).toBeCloseTo(0);
    expect(calm.opacity).toBe(1);
    expect(calm.height).toBeLessThan(5.5);
    // Al final: hundidas, con la bruma cerca, transparentes y desenfocadas.
    expect(exitFrame(1, false)).toMatchObject({ height: -1.5, fogDepth: 3, opacity: 0, blur: 6 });
  });

  it("con movimiento reducido solo hay fundido", () => {
    expect(exitFrame(0.5, true)).toMatchObject({ amplitude: 2.5, height: 5.5, fogDepth: 15, opacity: 0.5, blur: 0 });
  });
});
