"use client"

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent } from "@/components/ui/sheet"

export type EventPeekLabels = { previous: string; next: string; close: string }
const DEFAULT_LABELS: EventPeekLabels = { previous: "Evento anterior", next: "Evento siguiente", close: "Cerrar detalle" }

export type EventPeekProps = {
  labels?: Partial<EventPeekLabels>
  // Hay evento seleccionado. Sin él se muestran `children` (estado sin selección).
  open: boolean
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
  title?: ReactNode
  header?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  children?: ReactNode
  className?: string
}

function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(true)
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return
    const mq = window.matchMedia("(min-width: 1024px)")
    const sync = () => setDesktop(mq.matches)
    sync()
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [])
  return desktop
}

// Esc/↑/↓ no actúan si el foco está en un campo editable o en otro diálogo.
function isEditable(t: HTMLElement): boolean {
  return Boolean(t.closest("input,textarea,select,[contenteditable=''],[contenteditable=true]"))
}
function inOtherDialog(t: HTMLElement, own: Element | null): boolean {
  const d = t.closest("[role=dialog]")
  return d !== null && d !== own
}

function PeekBody({
  titleId,
  title,
  header,
  meta,
  actions,
  footer,
  onClose,
  onPrev,
  onNext,
  labels,
}: Pick<EventPeekProps, "title" | "header" | "meta" | "actions" | "footer" | "onClose" | "onPrev" | "onNext"> & {
  titleId: string
  labels: EventPeekLabels
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-base font-semibold break-words">
            {title}
          </h3>
          {header}
        </div>
        {onPrev && (
          <Button variant="ghost" size="icon-sm" onClick={onPrev} aria-label={labels.previous}>
            <ChevronUpIcon aria-hidden />
          </Button>
        )}
        {onNext && (
          <Button variant="ghost" size="icon-sm" onClick={onNext} aria-label={labels.next}>
            <ChevronDownIcon aria-hidden />
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={labels.close}>
          <XIcon aria-hidden />
        </Button>
      </div>
      {meta && <div className="flex flex-col gap-2 text-sm">{meta}</div>}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      {footer && <div className="border-t pt-3 text-sm">{footer}</div>}
    </div>
  )
}

// Panel de detalle reutilizable: columna lateral (≥ lg) o Sheet inferior (móvil).
// Esc cierra y devuelve el foco a quien lo abrió; ↑/↓ recorren los eventos.
export function EventPeek({ open, onClose, onPrev, onNext, children, className, labels: labelsProp, ...slots }: EventPeekProps) {
  const desktop = useIsDesktop()
  const labels = { ...DEFAULT_LABELS, ...labelsProp }
  const titleId = useId()
  const openerRef = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)

  // Guarda el elemento enfocado al abrir y lo restaura al cerrar.
  useEffect(() => {
    if (open && !wasOpen.current) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    }
    if (!open && wasOpen.current) {
      const el = openerRef.current
      openerRef.current = null
      if (el?.isConnected) el.focus()
    }
    wasOpen.current = open
  }, [open])

  // En columna lateral Esc cierra aunque el foco siga en el calendario.
  useEffect(() => {
    if (!open || !desktop) return
    const h = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return
      const t = e.target instanceof HTMLElement ? e.target : document.body
      if (isEditable(t) || inOtherDialog(t, null)) return
      onClose()
    }
    document.addEventListener("keydown", h)
    return () => document.removeEventListener("keydown", h)
  }, [open, desktop, onClose])

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!open || e.defaultPrevented) return
    const t = e.target as HTMLElement
    if (e.key === "Escape") {
      if (desktop || isEditable(t) || inOtherDialog(t, e.currentTarget)) return // escritorio: listener de documento
      e.preventDefault()
      onClose()
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (isEditable(t)) return
      const fn = e.key === "ArrowDown" ? onNext : onPrev
      if (!fn) return
      e.preventDefault()
      fn()
    }
  }

  if (!open) {
    return (
      <aside role="complementary" aria-label="Detalle" data-slot="event-peek" className={cn("flex flex-col gap-3", className)}>
        {children}
      </aside>
    )
  }

  if (!desktop) {
    return (
      <Sheet open onOpenChange={(o, details) => {
        const ev = (details as { event?: Event } | undefined)?.event
        if (!o && !ev?.defaultPrevented) onClose()
      }}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          aria-labelledby={titleId}
          onKeyDown={onKeyDown}
          className={cn("max-h-[85vh] overflow-y-auto p-4", className)}
        >
          <PeekBody titleId={titleId} onClose={onClose} onPrev={onPrev} onNext={onNext} labels={labels} {...slots} />
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <aside
      role="complementary"
      aria-labelledby={titleId}
      data-slot="event-peek"
      onKeyDown={onKeyDown}
      className={cn("rounded-xl border bg-card p-4", className)}
    >
      <PeekBody titleId={titleId} onClose={onClose} onPrev={onPrev} onNext={onNext} labels={labels} {...slots} />
    </aside>
  )
}
