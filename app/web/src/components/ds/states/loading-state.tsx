// Estado de carga con esqueletos y anuncio para lectores de pantalla.
import { Skeleton } from "@/components/ui/skeleton"

export function LoadingState({ label = "Cargando…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} aria-hidden className="h-9 w-full" />
      ))}
    </div>
  )
}
