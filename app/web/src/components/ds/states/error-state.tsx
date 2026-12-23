// Estado de error con botón de reintentar.
import type { ReactNode } from "react"
import { RotateCwIcon, TriangleAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

export function ErrorState({
  title = "Algo ha fallado",
  description = "No se pudieron cargar los datos.",
  onRetry,
  retrying,
}: {
  title?: string
  description?: ReactNode
  onRetry?: () => void
  retrying?: boolean
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-6 text-center">
      <TriangleAlertIcon aria-hidden className="size-6 text-destructive" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-xs text-sm text-muted-foreground">{description}</p>
      {onRetry && (
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="mt-1">
          <RotateCwIcon aria-hidden className={retrying ? "animate-spin" : undefined} />
          {retrying ? "Reintentando…" : "Reintentar"}
        </Button>
      )}
    </div>
  )
}
