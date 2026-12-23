// Sin permiso: dice qué falta y a quién pedirlo. No es un fallo, no se reintenta.
import type { ReactNode } from "react"
import Link from "next/link"
import { LockIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

export function NoPermission({
  title = "No tienes permiso para ver esto",
  description = "Tu rol no lo incluye. Si lo necesitas, pídeselo a quien administra los usuarios.",
  action = (
    <Button variant="outline" nativeButton={false} render={<Link href="/" />}>
      Ir al resumen
    </Button>
  ),
}: {
  title?: string
  description?: ReactNode
  /** Botón de salida; null para no poner ninguno. */
  action?: ReactNode
}) {
  return (
    <div role="status" className="mx-auto flex w-full max-w-md flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-center">
      <LockIcon aria-hidden className="size-6 text-muted-foreground" />
      <h1 className="text-sm font-medium">{title}</h1>
      <p className="text-sm text-muted-foreground">{description}</p>
      {action && <div className="mt-1">{action}</div>}
    </div>
  )
}
