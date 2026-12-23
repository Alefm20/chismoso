import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AttachButton, AttachmentChips } from "./attachments";
import { pickFiles } from "../state/pick-files";

afterEach(cleanup);
const file = (name: string, size = 10) => new File([new Uint8Array(size)], name);

describe("adjuntos", () => {
  it("admite imágenes, PDF y texto hasta 4 y 5 MB, y dice por qué descarta", () => {
    expect(pickFiles([], [file("a.png"), file("b.PDF"), file("c.txt")]).files).toHaveLength(3);
    expect(pickFiles([], [file("x.exe")]).rejected).toContain("solo imágenes");
    expect(pickFiles([], [file("g.png", 5 * 1024 * 1024 + 1)]).rejected).toContain("5 MB");
    const four = ["1.png", "2.png", "3.png", "4.png"].map((n) => file(n));
    expect(pickFiles(four, [file("5.png")])).toMatchObject({ files: four, rejected: expect.stringContaining("4 archivos") });
  });

  it("el botón entrega lo elegido y cada chip se puede quitar", () => {
    const onPick = vi.fn();
    const onRemove = vi.fn();
    render(
      <>
        <AttachButton onPick={onPick} />
        <AttachmentChips names={["oferta.pdf"]} onRemove={onRemove} />
      </>,
    );
    fireEvent.change(screen.getByTestId("attach-input"), { target: { files: [file("foto.png")] } });
    expect(onPick.mock.calls[0][0][0].name).toBe("foto.png");
    fireEvent.click(screen.getByRole("button", { name: "Quitar oferta.pdf" }));
    expect(onRemove).toHaveBeenCalledWith(0);
  });
});
