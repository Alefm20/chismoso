import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { EventPeek } from "./event-peek"

afterEach(cleanup)

function setup(open = true) {
  const fns = { onClose: vi.fn(), onPrev: vi.fn(), onNext: vi.fn() }
  const view = render(
    <div>
      <button>abridor</button>
      <EventPeek
        open={open}
        title="Entrevista X"
        header={<span>cabecera</span>}
        meta={<p>meta</p>}
        actions={<button>Editar</button>}
        footer={<a href="#">Ver detalle</a>}
        {...fns}
      >
        <p>sin selección</p>
      </EventPeek>
    </div>,
  )
  return { ...fns, ...view }
}

describe("EventPeek", () => {
  it("sin selección muestra children en un complementary", () => {
    setup(false)
    expect(screen.getByRole("complementary")).toBeTruthy()
    expect(screen.getByText("sin selección")).toBeTruthy()
  })
  it("con selección muestra los huecos y se etiqueta por el título", () => {
    setup()
    const aside = screen.getByRole("complementary", { name: "Entrevista X" })
    for (const t of ["cabecera", "meta", "Editar", "Ver detalle"]) expect(aside.textContent).toContain(t)
    expect(screen.queryByText("sin selección")).toBeNull()
  })
  it("Esc cierra y ↑/↓ van a anterior/siguiente", () => {
    const { onClose, onPrev, onNext } = setup()
    const edit = screen.getByRole("button", { name: "Editar" })
    fireEvent.keyDown(edit, { key: "ArrowDown" })
    fireEvent.keyDown(edit, { key: "ArrowUp" })
    expect(onNext).toHaveBeenCalledTimes(1)
    expect(onPrev).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(edit, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it("el botón cerrar llama a onClose", () => {
    const { onClose } = setup()
    fireEvent.click(screen.getByRole("button", { name: "Cerrar detalle" }))
    expect(onClose).toHaveBeenCalled()
  })
  it("al cerrar devuelve el foco a quien lo abrió", () => {
    const onClose = vi.fn()
    const tree = (open: boolean) => (
      <div>
        <button>abridor</button>
        <EventPeek open={open} onClose={onClose} title="T" />
      </div>
    )
    const { rerender } = render(tree(false))
    const opener = screen.getByRole("button", { name: "abridor" })
    opener.focus()
    rerender(tree(true))
    screen.getByRole("button", { name: "Cerrar detalle" }).focus()
    expect(document.activeElement).not.toBe(opener)
    rerender(tree(false))
    expect(document.activeElement).toBe(opener)
  })
  it("Esc no cierra si el foco está en un campo editable ni dentro de otro diálogo", () => {
    const onClose = vi.fn()
    render(
      <div>
        <EventPeek open onClose={onClose} title="T" meta={<input aria-label="nota" />} />
        <div role="dialog" aria-label="otro">
          <button>dentro</button>
        </div>
      </div>,
    )
    fireEvent.keyDown(screen.getByLabelText("nota"), { key: "Escape" })
    fireEvent.keyDown(screen.getByRole("button", { name: "dentro" }), { key: "Escape" })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it("botones anterior/siguiente en el panel (útiles sin teclado)", () => {
    const { onPrev, onNext } = setup()
    fireEvent.click(screen.getByRole("button", { name: "Evento anterior" }))
    fireEvent.click(screen.getByRole("button", { name: "Evento siguiente" }))
    expect(onPrev).toHaveBeenCalledTimes(1)
    expect(onNext).toHaveBeenCalledTimes(1)
  })
  it("etiquetas propias para anterior/siguiente/cerrar", () => {
    render(<EventPeek open onClose={() => {}} onPrev={() => {}} onNext={() => {}} title="T" labels={{ previous: "Anterior X", next: "Siguiente X", close: "Cerrar X" }} />)
    for (const n of ["Anterior X", "Siguiente X", "Cerrar X"]) expect(screen.getByRole("button", { name: n })).toBeTruthy()
  })
})
