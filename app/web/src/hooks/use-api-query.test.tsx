import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { announceDataChange } from "@/lib/api/data-changing-tools"
import { useApiQuery } from "./use-api-query"

afterEach(cleanup)

it("vuelve a pedir los datos cuando el chat cambia algo, sin quitar los que se ven, y para al desmontarse", async () => {
  let price = "100"
  const fetcher = vi.fn(async () => price)
  const { result, unmount } = renderHook(() => useApiQuery(fetcher))
  await waitFor(() => expect(result.current.data).toBe("100"))
  price = "90"
  act(() => announceDataChange())
  expect(result.current.data).toBe("100")
  await waitFor(() => expect(result.current.data).toBe("90"))
  unmount()
  announceDataChange()
  expect(fetcher).toHaveBeenCalledTimes(2)
})
