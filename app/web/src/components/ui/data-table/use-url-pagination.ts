"use client"

import { useCallback, useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"

export interface UseUrlPaginationOptions {
  defaultPageSize?: number
}

export function useUrlPagination({ defaultPageSize = 25 }: UseUrlPaginationOptions = {}) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const build = useCallback(
    (params: URLSearchParams) => {
      const qs = params.toString()
      return qs ? `${pathname}?${qs}` : pathname
    },
    [pathname],
  )

  const hrefForPage = useCallback(
    (page: number) => {
      const params = new URLSearchParams(searchParams.toString())
      if (page <= 1) params.delete("page")
      else params.set("page", String(page))
      return build(params)
    },
    [searchParams, build],
  )

  const setPageSize = useCallback(
    (size: number) => {
      const params = new URLSearchParams(searchParams.toString())
      params.delete("page")
      if (size === defaultPageSize) params.delete("pageSize")
      else params.set("pageSize", String(size))
      const href = build(params)
      startTransition(() => router.push(href))
    },
    [searchParams, build, defaultPageSize, router],
  )

  return { hrefForPage, setPageSize, isPending }
}
