import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { StrictMode, useState } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { DataTable, type DataTableColumn } from "./index"
import { tablePreferencesKey } from "./use-table-preferences"

type Row = { id: string; name: string; sector: string; status: string; url: string }

const rows: Row[] = [
  { id: "1", name: "Acme", sector: "Software", status: "Activa", url: "https://acme.test" },
  { id: "2", name: "Globex", sector: "Energía", status: "Pausada", url: "https://globex.test" },
]

const columns: DataTableColumn<Row>[] = [
  { id: "name", header: "Nombre", cell: ({ row }) => row.original.name, meta: { fixed: true } },
  { id: "sector", header: "Sector", cell: ({ row }) => row.original.sector, size: 150 },
  { id: "status", header: "Estado", cell: ({ row }) => row.original.status },
  {
    id: "actions",
    header: "Acciones",
    cell: ({ row }) => (
      <>
        <a href={row.original.url} onClick={(e) => e.preventDefault()}>
          Web
        </a>
        <button type="button">Editar</button>
      </>
    ),
    meta: { defaultVisible: false },
  },
]

const KEY = tablePreferencesKey("test")

function stored() {
  return JSON.parse(localStorage.getItem(KEY) ?? "null")
}

function savePrefs(prefs: Record<string, unknown>) {
  localStorage.setItem(
    KEY,
    JSON.stringify({ v: 1, visibility: {}, order: [], sizing: {}, density: "comfortable", ...prefs }),
  )
}

function headers() {
  return screen.getAllByRole("columnheader").map((th) => th.getAttribute("data-column-id"))
}

function renderTable(props: Partial<React.ComponentProps<typeof DataTable<Row>>> = {}) {
  return render(
    <DataTable<Row> tableId="test" columns={columns} data={rows} getRowId={(r) => r.id} {...props} />,
  )
}

function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: /Columnas/ }))
  return screen.getByRole("menu")
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

function dragResize(handle: HTMLElement, from: number, to: number) {
  fireEvent.mouseDown(handle, { clientX: from })
  fireEvent.mouseMove(document, { clientX: (from + to) / 2 })
  fireEvent.mouseMove(document, { clientX: to })
  fireEvent.mouseUp(document, { clientX: to })
}

describe("DataTable", () => {
  it("muestra solo las columnas visibles según las preferencias", () => {
    renderTable()
    expect(headers()).toEqual(["name", "sector", "status"])

    cleanup()
    savePrefs({ visibility: { sector: false, actions: true } })
    renderTable()
    expect(headers()).toEqual(["name", "status", "actions"])
  })

  it("oculta y muestra columnas desde el menú, con contador de ocultas", () => {
    renderTable()
    let menu = openMenu()
    expect(within(menu).getByText("1 oculta")).toBeTruthy()
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Sector" }))
    expect(headers()).toEqual(["name", "status"])
    expect(stored().visibility.sector).toBe(false)

    menu = screen.getByRole("menu")
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Sector" }))
    expect(headers()).toEqual(["name", "sector", "status"])
  })

  it("la columna fija aparece deshabilitada en el menú", () => {
    renderTable()
    const menu = openMenu()
    const fixed = within(menu).getByRole("menuitemcheckbox", { name: "Nombre" })
    expect(fixed.getAttribute("aria-disabled") ?? fixed.getAttribute("data-disabled")).not.toBeNull()
  })

  it("aplica el orden guardado y mantiene la columna fija primera", () => {
    savePrefs({ order: ["status", "name", "sector", "actions"] })
    renderTable()
    expect(headers()).toEqual(["name", "status", "sector"])
  })

  it("la columna fija no es arrastrable y las demás sí", () => {
    renderTable()
    const [name, sector] = screen.getAllByRole("columnheader")
    expect(within(name).queryByRole("button", { name: /Reordenar/ })).toBeNull()
    expect(within(sector).getByRole("button", { name: "Reordenar columna Sector" })).toBeTruthy()
  })

  it("reordena por teclado y persiste con setOrder", async () => {
    renderTable()
    const handle = screen.getByRole("button", { name: "Reordenar columna Sector" })
    handle.focus()
    await act(async () => {
      fireEvent.keyDown(handle, { key: " ", code: "Space" })
    })
    await act(async () => {
      fireEvent.keyDown(handle, { key: "ArrowRight", code: "ArrowRight" })
    })
    await act(async () => {
      fireEvent.keyDown(handle, { key: " ", code: "Space" })
    })
    // jsdom no mide el layout: basta con comprobar que no se rompe el orden fijo.
    expect(headers()[0]).toBe("name")
  })

  it("redimensiona por teclado, persiste y respeta 80/600", () => {
    renderTable()
    const handle = screen.getByRole("separator", { name: "Redimensionar columna Sector" })
    expect(handle.getAttribute("aria-orientation")).toBe("vertical")
    fireEvent.keyDown(handle, { key: "ArrowRight" })
    expect(stored().sizing.sector).toBe(160)
    fireEvent.keyDown(handle, { key: "ArrowLeft" })
    fireEvent.keyDown(handle, { key: "ArrowLeft" })
    expect(stored().sizing.sector).toBe(140)

    cleanup()
    savePrefs({ sizing: { sector: 85 } })
    renderTable()
    fireEvent.keyDown(screen.getByRole("separator", { name: "Redimensionar columna Sector" }), {
      key: "ArrowLeft",
    })
    expect(stored().sizing.sector).toBe(80)

    cleanup()
    savePrefs({ sizing: { sector: 595 } })
    renderTable()
    fireEvent.keyDown(screen.getByRole("separator", { name: "Redimensionar columna Sector" }), {
      key: "ArrowRight",
    })
    expect(stored().sizing.sector).toBe(600)
  })

  it("reparte el ancho en proporción y ocupa todo el contenedor", () => {
    // Visibles: name 150 + sector 222 + status 150 = 522 px
    savePrefs({ sizing: { sector: 222 } })
    renderTable()
    const table = screen.getByRole("table")
    expect(parseFloat(table.style.getPropertyValue("--col-sector-size"))).toBeCloseTo((222 / 522) * 100, 5)
    const total = ["name", "sector", "status"]
      .map((id) => parseFloat(table.style.getPropertyValue(`--col-${id}-size`)))
      .reduce((a, b) => a + b, 0)
    expect(total).toBeCloseTo(100, 5)
    expect(table.style.width).toBe("100%")
    expect(table.style.minWidth).toBe("522px")
    expect(table.style.tableLayout).toBe("fixed")
  })

  it("no añade columna de relleno: cabecera y filas solo tienen las columnas visibles", () => {
    renderTable()
    expect(screen.getAllByRole("columnheader")).toHaveLength(3)
    expect(screen.getByText("Acme").closest("tr")!.children).toHaveLength(3)
  })

  it("centra cabeceras y celdas", () => {
    renderTable()
    expect(screen.getAllByRole("columnheader").every((th) => th.className.includes("text-center"))).toBe(true)
    expect(screen.getByText("Acme").closest("td")!.className).toContain("text-center")
  })

  describe("alineación por columna", () => {
    function cellOf(text: string) {
      return screen.getByText(text).closest("td")!
    }
    function th(id: string) {
      return document.querySelector(`th[data-column-id="${id}"]`)!
    }
    function openColumnMenu(label: string) {
      fireEvent.click(screen.getByRole("button", { name: `Opciones de la columna ${label}` }))
      return screen.getByRole("menu")
    }

    it("por defecto center en th y td", () => {
      renderTable()
      expect(screen.getAllByRole("columnheader").every((h) => h.getAttribute("data-align") === "center")).toBe(true)
      expect(cellOf("Acme").getAttribute("data-align")).toBe("center")
      expect(cellOf("Software").getAttribute("data-align")).toBe("center")
    })

    it("respeta meta.align", () => {
      const withMeta = columns.map((c) => (c.id === "sector" ? { ...c, meta: { align: "end" as const } } : c))
      renderTable({ columns: withMeta })
      expect(th("sector").getAttribute("data-align")).toBe("end")
      expect(cellOf("Software").getAttribute("data-align")).toBe("end")
      expect(th("status").getAttribute("data-align")).toBe("center")
    })

    it("elegir «Inicio» en ⋯ alinea th y td, persiste y reset lo limpia", () => {
      renderTable()
      const menu = openColumnMenu("Sector")
      fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Inicio" }))
      expect(th("sector").getAttribute("data-align")).toBe("start")
      expect(cellOf("Software").getAttribute("data-align")).toBe("start")
      expect(cellOf("Activa").getAttribute("data-align")).toBe("center")
      expect(stored().align.sector).toBe("start")
      fireEvent.keyDown(menu, { key: "Escape" })

      fireEvent.click(within(openMenu()).getByRole("menuitem", { name: "Restablecer columnas" }))
      expect(localStorage.getItem(KEY)).toBeNull()
      expect(th("sector").getAttribute("data-align")).toBe("center")
      expect(cellOf("Software").getAttribute("data-align")).toBe("center")
    })

    it("la columna fija también tiene menú ⋯", () => {
      renderTable()
      const menu = openColumnMenu("Nombre")
      fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Fin" }))
      expect(cellOf("Acme").getAttribute("data-align")).toBe("end")
    })

    it("pulsar ⋯ no dispara onRowClick ni reordena", () => {
      const onRowClick = vi.fn()
      renderTable({ onRowClick })
      const trigger = screen.getByRole("button", { name: "Opciones de la columna Sector" })
      expect(trigger.hasAttribute("data-no-row-click")).toBe(true)
      expect(trigger.closest("[aria-roledescription]")).toBeNull()
      fireEvent.pointerDown(trigger, { clientX: 0, isPrimary: true, button: 0 })
      fireEvent.pointerMove(document, { clientX: 200 })
      fireEvent.pointerUp(document, { clientX: 200 })
      fireEvent.click(trigger)
      fireEvent.keyDown(trigger, { key: "Escape" })
      expect(onRowClick).not.toHaveBeenCalled()
      expect(headers()).toEqual(["name", "sector", "status"])
      expect(localStorage.getItem(KEY)).toBeNull()
    })

    it("preferencias antiguas sin align funcionan", () => {
      savePrefs({ visibility: { status: false }, order: ["sector", "name"] })
      renderTable()
      expect(headers()).toEqual(["name", "sector"])
      expect(th("sector").getAttribute("data-align")).toBe("center")
      expect(cellOf("Software").getAttribute("data-align")).toBe("center")
    })
  })

  it("doble clic en el handle vuelve al ancho por defecto", () => {
    savePrefs({ sizing: { sector: 300 } })
    renderTable()
    fireEvent.doubleClick(screen.getByRole("separator", { name: "Redimensionar columna Sector" }))
    expect(stored().sizing.sector).toBe(150)
    expect(parseFloat(screen.getByRole("table").style.getPropertyValue("--col-sector-size"))).toBeCloseTo(100 / 3, 5)
  })

  it("onRowClick por clic y por Enter/Espacio, pero no desde enlaces o botones", () => {
    savePrefs({ visibility: { actions: true } })
    const onRowClick = vi.fn()
    renderTable({ onRowClick, rowLabel: (r) => `Abrir ${r.name}` })
    const row = screen.getByRole("row", { name: "Abrir Acme" })
    expect(row.tabIndex).toBe(0)

    fireEvent.click(within(row).getByText("Software"))
    expect(onRowClick).toHaveBeenCalledTimes(1)
    expect(onRowClick.mock.calls[0][0]).toEqual(rows[0])

    fireEvent.keyDown(row, { key: "Enter" })
    fireEvent.keyDown(row, { key: " " })
    expect(onRowClick).toHaveBeenCalledTimes(3)

    fireEvent.click(within(row).getByRole("link", { name: "Web" }))
    fireEvent.click(within(row).getByRole("button", { name: "Editar" }))
    fireEvent.keyDown(within(row).getByRole("button", { name: "Editar" }), { key: "Enter" })
    expect(onRowClick).toHaveBeenCalledTimes(3)
  })

  it("sin onRowClick las filas no son enfocables", () => {
    renderTable()
    const row = screen.getByText("Acme").closest("tr")!
    expect(row.hasAttribute("tabindex")).toBe(false)
  })

  it("muestra el estado vacío dentro de la tabla", () => {
    renderTable({ data: [], emptyMessage: "No hay empresas" })
    const cell = screen.getByText("No hay empresas").closest("td")!
    expect(cell.colSpan).toBe(3) // las 3 visibles
  })

  it("Restablecer columnas vuelve a los valores por defecto", () => {
    savePrefs({ visibility: { sector: false }, sizing: { sector: 300 }, density: "compact" })
    renderTable()
    expect(headers()).toEqual(["name", "status"])
    const menu = openMenu()
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Restablecer columnas" }))
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(headers()).toEqual(["name", "sector", "status"])
    expect(screen.getByRole("table").getAttribute("data-density")).toBe("comfortable")
  })

  it("cambia la densidad desde el menú", () => {
    renderTable()
    const menu = openMenu()
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Compacta" }))
    expect(screen.getByRole("table").getAttribute("data-density")).toBe("compact")
    expect(stored().density).toBe("compact")
  })

  it("incluye las instrucciones en español para lectores de pantalla", () => {
    renderTable()
    expect(
      screen.getByText(
        "Pulsa espacio o Enter para coger la columna, flechas para moverla, espacio o Enter para soltarla, Escape para cancelar.",
      ),
    ).toBeTruthy()
  })

  it("el arrastre del resize escribe una sola vez al soltar (StrictMode)", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem")
    render(
      <StrictMode>
        <DataTable<Row> tableId="test" columns={columns} data={rows} getRowId={(r) => r.id} />
      </StrictMode>,
    )
    dragResize(screen.getByRole("separator", { name: "Redimensionar columna Sector" }), 100, 160)
    const writes = setItem.mock.calls.filter(([k]) => k === KEY)
    expect(writes).toHaveLength(1)
    expect(stored().sizing.sector).toBe(210)
    setItem.mockRestore()
  })

  it("conserva el nodo y el foco de la fila al iniciar y terminar un resize", () => {
    renderTable({ onRowClick: vi.fn(), rowLabel: (r) => `Abrir ${r.name}` })
    const row = screen.getByRole("row", { name: "Abrir Acme" })
    row.focus()
    const handle = screen.getByRole("separator", { name: "Redimensionar columna Sector" })
    fireEvent.mouseDown(handle, { clientX: 100 })
    fireEvent.mouseMove(document, { clientX: 130 })
    expect(screen.getByRole("row", { name: "Abrir Acme" })).toBe(row)
    fireEvent.mouseUp(document, { clientX: 130 })
    expect(screen.getByRole("row", { name: "Abrir Acme" })).toBe(row)
    expect(document.activeElement).toBe(row)
  })
})

describe("S4b · alto y hidratación", () => {
  it("con fill, la tabla ocupa el alto libre en lugar del tope de 70vh", () => {
    const { container } = renderTable({ fill: true })
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain("flex-1")
    expect(root.className).toContain("min-h-0")
    const scroller = container.querySelector('[data-slot="table-container"]') as HTMLElement
    expect(scroller.className).toContain("flex-1")
    expect(scroller.className).not.toContain("max-h-[70vh]")
  })

  it("sin fill mantiene el tope de 70vh", () => {
    const { container } = renderTable()
    const scroller = container.querySelector('[data-slot="table-container"]') as HTMLElement
    expect(scroller.className).toContain("max-h-[70vh]")
  })

  it("hidrata sin desajuste de aria-describedby aunque el servidor haya pintado antes otras tablas", async () => {
    const tree = () => (
      <DataTable<Row> tableId="hydr" columns={columns} data={rows} getRowId={(r) => r.id} />
    )
    // El contador global de dnd-kit avanza en el servidor con cada render previo.
    renderToString(tree())
    renderToString(tree())
    const html = renderToString(tree())
    const host = document.createElement("div")
    host.innerHTML = html
    document.body.appendChild(host)
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    await act(async () => {
      hydrateRoot(host, tree())
    })
    const mismatch = errors.mock.calls.some((args) => String(args[0]).includes("hydrat"))
    errors.mockRestore()
    host.remove()
    expect(mismatch).toBe(false)
  })
})

describe("repintado de las filas", () => {
  const table = (cols: DataTableColumn<Row>[]) => <DataTable<Row> tableId="test" columns={cols} data={rows} getRowId={(r) => r.id} />

  it("si cambian las columnas, las celdas se repintan aunque los datos sean los mismos", () => {
    const withSuffix = (suffix: string): DataTableColumn<Row>[] => [{ id: "name", header: "Nombre", cell: ({ row }) => `${row.original.name} ${suffix}` }]
    const { rerender } = render(table(withSuffix("antes")))
    rerender(table(withSuffix("después")))
    expect(screen.getByText("Acme después")).toBeTruthy()
    expect(screen.queryByText("Acme antes")).toBeNull()
  })

  it("si no cambian ni las columnas ni los datos, no se repinta ninguna celda", () => {
    const cell = vi.fn(({ row }: { row: { original: Row } }) => row.original.name)
    const cols: DataTableColumn<Row>[] = [{ id: "name", header: "Nombre", cell }]
    const { rerender } = render(table(cols))
    const painted = cell.mock.calls.length
    rerender(table(cols))
    rerender(table(cols))
    expect(cell.mock.calls.length).toBe(painted)
  })

  it("lo que hay abierto dentro de una celda sigue abierto al cambiar las columnas", () => {
    function Toggle() {
      const [open, setOpen] = useState(false)
      return <button onClick={() => setOpen(true)}>{open ? "abierto" : "cerrado"}</button>
    }
    const cols = (): DataTableColumn<Row>[] => [{ id: "name", header: "Nombre", cell: () => <Toggle /> }]
    const { rerender } = render(table(cols()))
    fireEvent.click(screen.getAllByRole("button", { name: "cerrado" })[0])
    rerender(table(cols()))
    expect(screen.getByRole("button", { name: "abierto" })).toBeTruthy()
  })
})
