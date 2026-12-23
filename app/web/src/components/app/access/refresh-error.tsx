"use client"
import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { ErrorState } from "@/components/ds/states/error-state"

/** Fallo de un componente de servidor: «Reintentar» vuelve a pedir la página. */
export function RefreshError({ title, description }: { title?: string; description?: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return <ErrorState title={title} description={description} retrying={pending} onRetry={() => start(() => router.refresh())} />
}
