import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { ChatInput } from "./chat-input";

// jsdom no calcula alturas: el texto «no cabe» a partir de 4 saltos de línea.
Object.defineProperty(HTMLTextAreaElement.prototype, "clientHeight", { configurable: true, get: () => 96 });
Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
  configurable: true,
  get(this: HTMLTextAreaElement) {
    return this.value.split("\n").length > 4 ? 200 : 96;
  },
});

afterEach(cleanup);

const LONG = "1\n2\n3\n4\n5";

function Host({ onSubmit = () => {} }: { onSubmit?: () => void }) {
  const [value, setValue] = useState("");
  return (
    <ChatInput value={value} maxLength={500} running={false} onChange={setValue} onStop={() => {}} onPickFiles={() => {}}
      onSubmit={() => { onSubmit(); setValue(""); }} />
  );
}

const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const expand = () => screen.queryByRole("button", { name: "Ampliar el cuadro de texto" });
const shrink = () => screen.queryByRole("button", { name: "Reducir el cuadro de texto" });

describe("ChatInput", () => {
  it("empieza en una línea, tiene tope de 4 y solo ofrece ampliar si el texto no cabe", () => {
    render(<Host />);
    expect(box().getAttribute("rows")).toBe("1");
    expect(box().className).toContain("min-h-[calc(1lh+1rem+2px)]");
    expect(box().className).toContain("max-h-[calc(4lh+1rem+2px)]");
    type("corto");
    expect(expand()).toBeNull();
    type(LONG);
    expect(expand()).toBeTruthy();
  });

  it("al ampliar se ajusta al texto con un tope, sin altura fija; Esc reduce sin llegar al contenedor", () => {
    const parent = vi.fn();
    render(<div onKeyDown={parent}><Host /></div>);
    type(LONG);
    fireEvent.click(expand()!);
    expect(box().className).toContain("max-h-[min(20rem,45vh)]");
    expect(box().className.split(" ")).not.toContain("h-[min(20rem,45vh)]");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(parent).not.toHaveBeenCalled();
    expect(box().className).not.toContain("h-[min(20rem,45vh)]");
    fireEvent.click(expand()!);
    fireEvent.click(shrink()!);
    expect(expand()).toBeTruthy();
  });

  it("si se monta con texto, deja el cursor al final", () => {
    render(<ChatInput value="a medias" maxLength={500} running={false} onChange={() => {}} onSubmit={() => {}} onStop={() => {}} onPickFiles={() => {}} />);
    expect(box().selectionStart).toBe("a medias".length);
  });

  it("al enviar vuelve al tamaño pequeño", () => {
    const onSubmit = vi.fn();
    render(<Host onSubmit={onSubmit} />);
    type(LONG);
    fireEvent.click(expand()!);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalled();
    expect(shrink()).toBeNull();
    type(LONG);
    expect(box().className).not.toContain("h-[min(20rem,45vh)]");
  });
});
