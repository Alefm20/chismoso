import { describe, expect, it, vi, afterEach } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { DataPagination } from "./data-pagination"

afterEach(cleanup)

function btn(name: string) {
  return screen.getByRole("button", { name }) as HTMLButtonElement
}

describe("DataPagination", () => {
  it("muestra el rango y la página", () => {
    render(<DataPagination page={2} pageSize={25} total={60} itemLabel="empresas" onPageChange={() => {}} />)
    expect(screen.getByText("26–50 de 60 empresas")).toBeTruthy()
    expect(screen.getByText("Página 2 de 3")).toBeTruthy()
    expect(screen.getByRole("navigation", { name: "Paginación" })).toBeTruthy()
  })

  it("rango final y texto por defecto", () => {
    render(<DataPagination page={3} pageSize={25} total={60} onPageChange={() => {}} />)
    expect(screen.getByText("51–60 de 60 resultados")).toBeTruthy()
  })

  it("página fuera de rango", () => {
    render(<DataPagination page={5} pageSize={25} total={60} onPageChange={() => {}} />)
    expect(screen.getByText("Página 5 sin resultados")).toBeTruthy()
  })

  it("deshabilita primera/anterior en la página 1", () => {
    render(<DataPagination page={1} pageSize={10} total={30} onPageChange={() => {}} />)
    expect(btn("Primera página").disabled).toBe(true)
    expect(btn("Página anterior").disabled).toBe(true)
    expect(btn("Página siguiente").disabled).toBe(false)
    expect(btn("Última página").disabled).toBe(false)
  })

  it("deshabilita siguiente/última en la última página", () => {
    render(<DataPagination page={3} pageSize={10} total={30} onPageChange={() => {}} />)
    expect(btn("Página siguiente").disabled).toBe(true)
    expect(btn("Última página").disabled).toBe(true)
    expect(btn("Primera página").disabled).toBe(false)
  })

  it("llama a onPageChange", () => {
    const onPageChange = vi.fn()
    render(<DataPagination page={2} pageSize={10} total={50} onPageChange={onPageChange} />)
    fireEvent.click(btn("Página siguiente"))
    fireEvent.click(btn("Página anterior"))
    fireEvent.click(btn("Primera página"))
    fireEvent.click(btn("Última página"))
    expect(onPageChange.mock.calls.map((c) => c[0])).toEqual([3, 1, 1, 5])
  })

  it("genera links con hrefForPage", () => {
    render(<DataPagination page={2} pageSize={10} total={50} hrefForPage={(n) => `/x?page=${n}`} />)
    const href = (name: string) => {
      const el = screen.getByRole("button", { name })
      expect(el.tagName).toBe("A")
      return el.getAttribute("href")
    }
    expect(href("Página siguiente")).toBe("/x?page=3")
    expect(href("Última página")).toBe("/x?page=5")
    expect(href("Página anterior")).toBe("/x?page=1")
  })

  it("sin onPageSizeChange no hay selector", () => {
    render(<DataPagination page={1} pageSize={10} total={50} onPageChange={() => {}} />)
    expect(screen.queryByText("Filas por página")).toBeNull()
  })

  it("el selector llama a onPageSizeChange", async () => {
    const onPageSizeChange = vi.fn()
    render(
      <DataPagination page={2} pageSize={25} total={500} onPageChange={() => {}} onPageSizeChange={onPageSizeChange} />,
    )
    vi.useFakeTimers()
    try {
      const trigger = screen.getByRole("combobox", { name: "Filas por página" })
      fireEvent.click(trigger)
      await act(async () => {
        await vi.runOnlyPendingTimersAsync()
      })
      const option = screen.getByRole("option", { name: "50" })
      // Base UI ignora clics que llegan justo al abrir la lista.
      act(() => {
        vi.advanceTimersByTime(500)
      })
      fireEvent.pointerDown(option)
      fireEvent.mouseDown(option)
      fireEvent.pointerUp(option)
      fireEvent.mouseUp(option)
      fireEvent.click(option)
      expect(onPageSizeChange).toHaveBeenCalledWith(50)
    } finally {
      vi.useRealTimers()
    }
  })

  it("pending deshabilita controles y marca aria-busy", () => {
    render(
      <DataPagination page={2} pageSize={25} total={500} pending onPageChange={() => {}} onPageSizeChange={() => {}} />,
    )
    expect(screen.getByRole("navigation", { name: "Paginación" }).getAttribute("aria-busy")).toBe("true")
    for (const name of ["Primera página", "Página anterior", "Página siguiente", "Última página"]) {
      expect(btn(name).disabled).toBe(true)
    }
    const trigger = screen.getByRole("combobox", { name: "Filas por página" })
    expect(trigger.hasAttribute("disabled") || trigger.getAttribute("aria-disabled") === "true" || trigger.hasAttribute("data-disabled")).toBe(true)
  })

  it("incluye un pageSize fuera de las opciones y lo muestra", async () => {
    render(<DataPagination page={1} pageSize={30} total={500} onPageChange={() => {}} onPageSizeChange={() => {}} />)
    const trigger = screen.getByRole("combobox", { name: "Filas por página" })
    expect(trigger.textContent).toContain("30")
    fireEvent.click(trigger)
    const options = await screen.findAllByRole("option")
    expect(options.map((o) => o.textContent)).toEqual(["10", "25", "30", "50", "100"])
  })

  it("total 0 no pinta nada", () => {
    const { container } = render(<DataPagination page={1} pageSize={10} total={0} onPageChange={() => {}} />)
    expect(container.innerHTML).toBe("")
  })
})
