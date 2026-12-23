"use client"

import { DataPagination, useUrlPagination } from "@/components/ui/data-table"

export function CompaniesPagination({
  page,
  pageSize,
  total,
}: {
  page: number
  pageSize: number
  total: number
}) {
  const { hrefForPage, setPageSize, isPending } = useUrlPagination({ defaultPageSize: 25 })
  return (
    <DataPagination
      page={page}
      pageSize={pageSize}
      total={total}
      itemLabel="empresas"
      hrefForPage={hrefForPage}
      onPageSizeChange={setPageSize}
      pending={isPending}
    />
  )
}
