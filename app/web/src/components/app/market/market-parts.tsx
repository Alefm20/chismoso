"use client"
// Piezas de las pantallas de competencias y ofertas: falta de tasa, equivalente en USD y datos
// que se descifran solo cuando la persona lo pide.
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { EyeIcon, EyeOffIcon, LockIcon } from "lucide-react"
import { ProductPicker } from "@/components/ds/forms/product-picker"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { errorMessage, unwrapAction, type ActionResult } from "@/lib/api/api-errors"
import type { Offer } from "@/lib/api/market-types"
import { formatPrice } from "@/lib/format"
import { formatRate } from "@/lib/fx/rates"
import { listCompetitors } from "@/server-actions/market"
import { effectiveRate } from "./market-utils"

export const WARNING_BADGE = "border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-300"

/** No había tasa para pasar el precio a USD: lo dice y lleva a elegirla. */
export function NoRate() {
  const { can } = usePermissions()
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <Badge variant="outline" className={WARNING_BADGE}>
        Sin tasa
      </Badge>
      {can("tasas.ver") && (
        <Link href="/rates/usage" className="text-xs underline underline-offset-4">
          Elegir la tasa
        </Link>
      )}
    </span>
  )
}

/** El precio vigente en USD, con la tasa con la que se calculó. */
export function UsdPrice({ offer }: { offer: Offer }) {
  if (!offer.price || !offer.currency) return "—"
  if (offer.priceUsd === null) return <NoRate />
  const rate = offer.currency === "USD" ? null : effectiveRate(offer.price, offer.currency, offer.priceUsd)
  return (
    <span className="inline-flex flex-col tabular-nums">
      <span>{formatPrice({ amount: offer.priceUsd, currency: "USD" })}</span>
      {offer.currency !== "USD" && (
        <span className="text-xs text-muted-foreground">{rate ? `1 ${rate.from} ${rate.approx ? "≈" : "="} ${rate.approx ? rate.rate : formatRate(rate.rate)} ${rate.to}` : "La tasa está en su ficha"}</span>
      )}
    </span>
  )
}

/** Nombre o teléfono de una persona. No se piden hasta pulsar: cada lectura se anota en Auditoría. */
export function PrivateData<T>({ label, load, children }: { label: string; load: () => Promise<ActionResult<T>>; children: (data: T, reload: () => Promise<void>) => ReactNode }) {
  const { can } = usePermissions()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function reveal() {
    setLoading(true)
    try {
      setData(unwrapAction(await load()))
      setError(null)
    } catch (err) {
      setData(null)
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  if (!can("contactos.ver")) {
    return (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <LockIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        Está cifrado. Hace falta el permiso para ver contactos.
      </p>
    )
  }
  return (
    <div className="flex flex-col items-start gap-3 text-sm">
      <p className="text-muted-foreground">Está cifrado. Cada vez que se abre, la consulta queda anotada en Auditoría con tu nombre y la hora.</p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {data !== null && children(data, reveal)}
      {data === null ? (
        <Button variant="outline" size="sm" disabled={loading} onClick={() => void reveal()}>
          <EyeIcon aria-hidden />
          {loading ? "Abriendo…" : label}
        </Button>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setData(null)}>
          <EyeOffIcon aria-hidden />
          Ocultar
        </Button>
      )}
    </div>
  )
}

/** Elegir una competencia entre todas las que no están archivadas. */
export function CompetitorPicker(props: Omit<Parameters<typeof ProductPicker>[0], "search">) {
  return (
    <ProductPicker
      placeholder="Sin indicar"
      emptyMessage="No hay ninguna competencia así."
      {...props}
      search={async (q) => unwrapAction(await listCompetitors({ pageSize: 20, ...(q && { q }) })).items.map((c) => ({ id: c.id, name: c.name, detail: c.province ?? undefined }))}
    />
  )
}
