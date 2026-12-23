import { describe, expect, it, vi, beforeEach } from "vitest"
import { renderHook } from "@testing-library/react"

const push = vi.fn()
let search = ""
vi.mock("next/navigation", () => ({
  usePathname: () => "/companies",
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ push }),
}))

import { useUrlPagination } from "./use-url-pagination"

beforeEach(() => {
  push.mockReset()
  search = ""
})

describe("useUrlPagination", () => {
  it("hrefForPage conserva params y borra page en la 1", () => {
    search = "q=acme&page=3"
    const { result } = renderHook(() => useUrlPagination())
    expect(result.current.hrefForPage(4)).toBe("/companies?q=acme&page=4")
    expect(result.current.hrefForPage(1)).toBe("/companies?q=acme")
  })

  it("hrefForPage sin params devuelve el pathname", () => {
    search = "page=2"
    const { result } = renderHook(() => useUrlPagination())
    expect(result.current.hrefForPage(1)).toBe("/companies")
  })

  it("setPageSize escribe pageSize y borra page", () => {
    search = "q=acme&page=3"
    const { result } = renderHook(() => useUrlPagination())
    result.current.setPageSize(50)
    expect(push).toHaveBeenCalledWith("/companies?q=acme&pageSize=50")
  })

  it("expone isPending (false en reposo)", () => {
    const { result } = renderHook(() => useUrlPagination())
    expect(result.current.isPending).toBe(false)
  })

  it("setPageSize con el valor por defecto borra pageSize", () => {
    search = "pageSize=50&page=2"
    const { result } = renderHook(() => useUrlPagination({ defaultPageSize: 25 }))
    result.current.setPageSize(25)
    expect(push).toHaveBeenCalledWith("/companies")
  })
})
