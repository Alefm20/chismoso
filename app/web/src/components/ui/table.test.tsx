import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table"

function renderTable(props: React.ComponentProps<typeof Table> = {}) {
  return render(
    <Table {...props}>
      <TableHeader>
        <TableRow>
          <TableHead>Col</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>Val</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )
}

afterEach(cleanup)

describe("Table", () => {
  it("sin props no activa sticky, compact ni interactive", () => {
    const { container } = renderTable()
    const table = container.querySelector("table")!
    expect(table.getAttribute("data-sticky")).toBeNull()
    expect(table.getAttribute("data-interactive")).toBeNull()
    expect(table.getAttribute("data-density")).toBe("comfortable")
    expect(container.querySelector('[data-slot="table-container"]')!.className).toContain("overflow-x-auto")
  })

  it("con props expone los data-attributes", () => {
    const { container } = renderTable({ stickyHeader: true, density: "compact", interactive: true })
    const table = container.querySelector("table")!
    expect(table.getAttribute("data-sticky")).toBe("true")
    expect(table.getAttribute("data-density")).toBe("compact")
    expect(table.getAttribute("data-interactive")).toBe("true")
    expect(table.hasAttribute("stickyHeader")).toBe(false)
  })

  it("pasa className y aria-busy al <table>", () => {
    const { container } = renderTable({ className: "mi-clase", "aria-busy": true })
    const table = container.querySelector("table")!
    expect(table.className).toContain("mi-clase")
    expect(table.getAttribute("aria-busy")).toBe("true")
  })

  it("sin props: thead sin sticky, fila sin cursor-pointer, contenedor sin max-h", () => {
    const { container } = renderTable()
    const box = container.querySelector('[data-slot="table-container"]')!
    expect(box.className).not.toContain("max-h")
    expect(box.className).not.toMatch(/(^| )overflow-auto/)
    expect(container.querySelector("thead")!.className).not.toContain("sticky")
    container.querySelectorAll("tr").forEach((tr) => {
      expect(tr.className).not.toContain("cursor-pointer")
    })
  })

  it("stickyHeader hace del contenedor el scroll container con max-h", () => {
    const { container } = renderTable({ stickyHeader: true })
    const box = container.querySelector('[data-slot="table-container"]')!
    expect(box.className).toContain("overflow-auto")
    expect(box.className).toContain("max-h-[70vh]")
  })

  it("containerClassName llega al contenedor y puede sobrescribir max-h", () => {
    const { container } = renderTable({
      stickyHeader: true,
      containerClassName: "max-h-96 extra",
    })
    const box = container.querySelector('[data-slot="table-container"]')!
    expect(box.className).toContain("extra")
    expect(box.className).toContain("max-h-96")
    expect(box.className).not.toContain("max-h-[70vh]")
    expect(container.querySelector("table")!.className).not.toContain("extra")
  })

  it("tabla anidada: los estilos compact usan selectores de hijo directo", () => {
    const { container } = render(
      <Table density="compact">
        <TableBody>
          <TableRow>
            <TableCell>
              <Table>
                <TableBody>
                  <TableRow>
                    <TableCell>interior</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    )
    const [outer, inner] = Array.from(container.querySelectorAll("table"))
    expect(outer.getAttribute("data-density")).toBe("compact")
    expect(inner.getAttribute("data-density")).toBe("comfortable")
    expect(outer.className).toContain("data-[density=compact]:[&>tbody>tr>td]:h-8")
    container.querySelectorAll("td").forEach((td) => {
      expect(td.className).not.toContain("compact")
    })
  })
})

describe("alineación de TableHead/TableCell", () => {
  function renderAligned(align?: "start" | "center" | "end") {
    render(
      <table>
        <thead>
          <tr>
            <TableHead align={align}>H</TableHead>
          </tr>
        </thead>
        <tbody>
          <tr>
            <TableCell align={align}>C</TableCell>
          </tr>
        </tbody>
      </table>,
    )
    return [document.querySelector("th")!, document.querySelector("td")!]
  }

  it("sin align: sin data-align ni clases nuevas", () => {
    const [th, td] = renderAligned()
    for (const el of [th, td]) {
      expect(el.hasAttribute("data-align")).toBe(false)
      expect(el.className).not.toContain("justify")
      expect(el.className).not.toContain("text-center")
      expect(el.className).not.toContain("text-right")
    }
    expect(th.className).toContain("text-left")
    expect(td.className).not.toContain("text-left")
  })

  it.each([
    ["start", "text-left", "*:justify-start"],
    ["center", "text-center", "*:justify-center"],
    ["end", "text-right", "*:justify-end"],
  ] as const)("align=%s aplica data-align y clases", (align, text, justify) => {
    const [th, td] = renderAligned(align)
    for (const el of [th, td]) {
      expect(el.getAttribute("data-align")).toBe(align)
      expect(el.className.split(" ")).toContain(text)
      expect(el.className.split(" ")).toContain(justify)
    }
    // tailwind-merge: la clase de alineación sustituye al text-left base
    if (align !== "start") expect(th.className.split(" ")).not.toContain("text-left")
  })
})

