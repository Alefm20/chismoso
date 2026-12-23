import { Suspense } from "react"
import { StoreIcon } from "lucide-react"
import { LoadingState } from "@/components/ds/states/loading-state"

// Pantallas de acceso: sin menú ni cabecera. Se abren sin sesión.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main lang="es" className="flex min-h-dvh flex-1 flex-col items-center justify-center gap-6 bg-muted/30 p-4">
      <div className="flex items-center gap-2">
        <span aria-hidden className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <StoreIcon className="size-4" />
        </span>
        <span className="text-base font-semibold">Chismoso</span>
      </div>
      <div className="w-full max-w-sm">
        <Suspense fallback={<LoadingState rows={4} />}>{children}</Suspense>
      </div>
    </main>
  )
}
