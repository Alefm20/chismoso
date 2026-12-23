"use client"
// Carga de datos en cliente con estados cargando / error / dato y recarga. `fetcher`
// llama a una server action y lanza ApiError si falla: `unwrapAction(await listUsers())`.
import { useCallback, useEffect, useRef, useState } from "react"
import { ApiError, errorMessage } from "@/lib/api/api-errors"
import { onDataChange } from "@/lib/api/data-changing-tools"

export type ApiQuery<T> = {
  data: T | undefined
  error: string | null
  /** Estado HTTP del fallo (403 = falta el permiso); null si no hay fallo. */
  status: number | null
  loading: boolean
  reload: () => Promise<void>
}

export function useApiQuery<T>(fetcher: () => Promise<T>, deps: readonly unknown[] = []): ApiQuery<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [failure, setFailure] = useState<{ message: string; status: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const fetcherRef = useRef(fetcher)
  // Si cambian los filtros con una carga en marcha, solo cuenta la última.
  const lastRef = useRef(0)
  useEffect(() => {
    fetcherRef.current = fetcher
  })

  const reload = useCallback(async () => {
    const turn = ++lastRef.current
    setLoading(true)
    try {
      const next = await fetcherRef.current()
      if (turn !== lastRef.current) return
      setData(next)
      setFailure(null)
    } catch (err) {
      if (turn === lastRef.current) setFailure({ message: errorMessage(err), status: err instanceof ApiError ? err.status : 0 })
    } finally {
      if (turn === lastRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    // Carga al montar y cuando cambian las dependencias (fetch externo).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  // El asistente cambió un dato: puede ser de los que se ven.
  useEffect(() => onDataChange(() => void reload()), [reload])

  return { data, error: failure?.message ?? null, status: failure?.status ?? null, loading, reload }
}
