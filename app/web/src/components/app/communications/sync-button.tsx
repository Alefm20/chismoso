"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { MailSyncResult } from "@/lib/api/mail-types"
import { syncMailbox } from "@/server-actions/mail"

export function describeSync(result: MailSyncResult): string {
  if (result.status === "EXPIRED") return "La autorización de Gmail ha caducado: vuelve a conectarla."
  if (result.status === "SKIPPED") return `Sincronización omitida${result.reason ? `: ${result.reason}` : "."}`
  const parts = [
    `${result.stored ?? 0} nuevos`,
    `${result.fetched ?? 0} revisados`,
    `${result.ignored ?? 0} ignorados`,
  ]
  if (result.errors) parts.push(`${result.errors} con error`)
  return `Sincronizado (${result.mode === "FULL" ? "completa" : "incremental"}): ${parts.join(", ")}.`
}

export function SyncButton({ disabled }: { disabled?: boolean }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)

  function sync() {
    startTransition(async () => {
      const result = await syncMailbox()
      if (result.error || !result.data) {
        const text = `No se pudo sincronizar: ${result.error ?? "Error inesperado"}`
        setMessage({ text, error: true })
        toast.error(text)
        return
      }
      const text = describeSync(result.data)
      const error = result.data.status !== "COMPLETED" || Boolean(result.data.errors)
      setMessage({ text, error })
      if (error) toast.warning(text)
      else toast.success(text)
      router.refresh()
    })
  }

  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" disabled={disabled || isPending} onClick={sync}>
        <RefreshCw aria-hidden className={isPending ? "animate-spin" : undefined} />
        {isPending ? "Sincronizando…" : "Sincronizar"}
      </Button>
      <p
        role="status"
        className={message?.error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
      >
        {message?.text}
      </p>
    </div>
  )
}
