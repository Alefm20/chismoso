import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MarkdownMessage } from "./markdown-message";

afterEach(cleanup);

const html = (content: string) =>
  render(<MarkdownMessage content={content} />).container;

describe("MarkdownMessage", () => {
  it("convierte las marcas en formato, sin enseñarlas", () => {
    const el = html("**Cabecera:** Ana\n\n- uno\n- dos");
    expect(el.textContent).not.toContain("**");
    expect(el.querySelector('[data-streamdown="strong"]')?.textContent).toBe("Cabecera:");
    expect(el.querySelectorAll("li")).toHaveLength(2);
  });

  it("a mitad del streaming no enseña una marca sin cerrar", () => {
    const el = html("Tu **Perf");
    expect(el.textContent).toContain("Perf");
    expect(el.textContent).not.toContain("*");
  });

  it("no carga imágenes ni HTML incrustado", () => {
    const el = html(
      'a ![x](https://evil.example/p.png) <img src="https://evil.example/q.png"> <iframe src="https://evil.example"></iframe> b',
    );
    expect(el.querySelector("img, iframe")).toBeNull();
  });

  it("los enlaces abren en pestaña nueva y no admiten javascript:", () => {
    const el = html("[web](https://example.com) [mal](javascript:alert(1))");
    const links = [...el.querySelectorAll("a")];
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("target")).toBe("_blank");
    expect(links[0].getAttribute("rel")).toContain("noreferrer");
  });
  it("un enlace enseña a dónde lleva de verdad, diga lo que diga su texto", () => {
    const el = html("[Banco](https://sitio-falso.example/entrar?x=1) y [https://banco.example](https://otro.example/a)");
    expect(el.textContent).toContain("Banco (sitio-falso.example)");
    expect(el.textContent).toContain("https://banco.example (otro.example)");
    expect(el.querySelector("a")?.getAttribute("title")).toBe("https://sitio-falso.example/entrar?x=1");
  });

  it("una dirección escrita tal cual no se repite", () => {
    expect(html("Mira https://example.com/a").textContent).toBe("Mira https://example.com/a");
  });

  it("solo http y https: lo demás queda como texto, también los enlaces de esta web", () => {
    const el = html("[a](mailto:x@example.com) [b](tel:123) [c](/settings/users) [d](data:text/html,x) [e](//otro.example)");
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("a");
  });

  it("mientras llega, las palabras entran animadas y un cursor marca el final", () => {
    const el = render(<MarkdownMessage content="Hola, te busco ofertas" streaming />).container;
    expect(el.querySelector("[data-sd-animate]")).not.toBeNull();
    expect(el.innerHTML).toContain("--streamdown-caret");
  });

  it("sin streaming no anima ni pinta cursor", () => {
    const el = html("Hola, te busco ofertas");
    expect(el.querySelector("[data-sd-animate]")).toBeNull();
    expect(el.innerHTML).not.toMatch(/--streamdown-caret|sd-caret/);
  });
});
