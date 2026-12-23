import { Suspense } from "react"
import { AppShell } from "@/components/app/app-shell"
import { SessionGate } from "@/components/app/access/session-gate"
import { LoadingState } from "@/components/ds/states/loading-state"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center p-6">
          <LoadingState label="Abriendo Chismoso…" rows={4} />
        </div>
      }
    >
      <SessionGate>
        <AppShell>{children}</AppShell>
      </SessionGate>
    </Suspense>
  )
}
