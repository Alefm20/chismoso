import { Suspense } from "react"
import { BrandName } from "@/components/app/brand-name"
import { LoadingState } from "@/components/ds/states/loading-state"

// Pantallas de acceso: sin menú ni cabecera. Se abren sin sesión.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-1 flex-col items-center justify-center gap-6 bg-muted/30 p-4">
      <BrandName className="text-3xl" />
      <div className="w-full max-w-sm">
        <Suspense fallback={<LoadingState rows={4} />}>{children}</Suspense>
      </div>
    </main>
  )
}
