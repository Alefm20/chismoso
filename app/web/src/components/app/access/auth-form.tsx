"use client"
// Piezas comunes de las pantallas de acceso: tarjeta, aviso y salto al terminar.
import { useEffect, type ReactNode } from "react"
import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { FormState } from "@/lib/actions/validate"
import { useFreshPage } from "@/lib/session/browser-person"

export function AuthCard({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  useFreshPage()
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg font-semibold">{title}</h1>
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

export function FormMessage({ error, success }: { error?: string | null; success?: string | null }) {
  if (!error && !success) return null
  const Icon = error ? TriangleAlertIcon : CircleCheckIcon
  return (
    <p
      role={error ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-lg border p-2 text-sm ${error ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/40"}`}
    >
      <Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${error ? "text-destructive" : "text-primary"}`} />
      {error || success}
    </p>
  )
}

/**
 * Al terminar bien, abre la ruta con una carga completa: así no queda en memoria nada
 * de otra persona. `replace` quita del historial la página (y el token de su dirección).
 */
export function useFormRedirect(state: FormState): boolean {
  const to = state.redirectTo
  useEffect(() => {
    if (to) window.location.replace(to)
  }, [to])
  return Boolean(to)
}

export const linkClass = "rounded-sm text-center text-sm text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
