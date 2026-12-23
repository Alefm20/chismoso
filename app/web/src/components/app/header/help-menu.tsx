"use client"

import { useMemo, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { motion, useReducedMotion, type Variants } from "motion/react"
import { CircleHelpIcon, type CircleHelpIconHandle } from "lucide-animated"
import { ArrowRight, Lightbulb } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { GENERAL_HELP, HELP_CONTENT } from "@/lib/help/help-content"
import { resolveHelp } from "@/lib/help/resolve-help"

// Ayuda contextual (REQ-083, DEC-068): un único menú en el header que elige
// la entrada del diccionario según la ruta. Las secciones entran escalonadas
// (misma idea que Reveal/AnimatedList, DEC-037) y se respeta reduced-motion.
const list: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.05, delayChildren: 0.04 } } }
const item: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 420, damping: 32 } },
}

export function HelpMenu() {
  const pathname = usePathname()
  const help = useMemo(() => resolveHelp(pathname, HELP_CONTENT, GENERAL_HELP), [pathname])
  // Se guarda la ruta en la que se abrió: al cambiar de pantalla el panel
  // queda cerrado, porque su contenido sería otro.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn !== null && openOn === pathname
  const setOpen = (next: boolean) => setOpenOn(next ? pathname : null)
  const icon = useRef<CircleHelpIconHandle>(null)
  // El foco entra por la cabecera: si fuera al primer enlace (al final), el
  // panel se abriría ya desplazado hacia abajo.
  const top = useRef<HTMLElement>(null)
  const reduce = useReducedMotion()

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) icon.current?.startAnimation()
      }}
    >
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Ayuda: ${help.title}`}
            onMouseEnter={() => icon.current?.startAnimation()}
            onMouseLeave={() => icon.current?.stopAnimation()}
          />
        }
      >
        <CircleHelpIcon ref={icon} size={20} />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        aria-label={`Ayuda de ${help.title}`}
        initialFocus={top}
        className="max-h-[min(70vh,640px)] w-[min(calc(100vw-2rem),420px)] gap-0 overflow-y-auto p-0"
      >
        <motion.div
          key={help.title}
          variants={list}
          initial={reduce ? false : "hidden"}
          animate="show"
          className="flex flex-col"
        >
          <motion.header ref={top} tabIndex={-1} variants={item} className="outline-none sticky top-0 z-10 border-b border-border bg-popover/95 px-4 py-3 backdrop-blur">
            <p className="text-xs font-medium text-muted-foreground">Ayuda</p>
            <h2 className="text-base font-semibold">{help.title}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{help.summary}</p>
          </motion.header>

          <div className="flex flex-col gap-4 px-4 py-3">
            {help.sections.map((section) => (
              <motion.section key={section.title} variants={item} aria-label={section.title}>
                <h3 className="text-sm font-semibold">{section.title}</h3>
                {section.description && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{section.description}</p>
                )}
                <dl className="mt-2 flex flex-col gap-1.5">
                  {section.actions.map((a) => (
                    <div key={a.label} className="rounded-md bg-muted/50 px-2.5 py-1.5">
                      <dt className="text-xs font-medium">{a.label}</dt>
                      <dd className="text-xs text-muted-foreground">{a.detail}</dd>
                    </div>
                  ))}
                </dl>
              </motion.section>
            ))}

            {help.tips && help.tips.length > 0 && (
              <motion.section variants={item} aria-label="Consejos" className="rounded-md border border-dashed border-border p-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                  <Lightbulb className="size-3.5 text-primary" aria-hidden /> Consejos
                </h3>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                  {help.tips.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </motion.section>
            )}

            {help.related && help.related.length > 0 && (
              <motion.nav variants={item} aria-label="Pantallas relacionadas" className="flex flex-wrap gap-1.5">
                {help.related.map((r) => (
                  <Link
                    key={r.href}
                    href={r.href}
                    onClick={() => setOpen(false)}
                    className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {r.label} <ArrowRight className="size-3" aria-hidden />
                  </Link>
                ))}
              </motion.nav>
            )}
          </div>
        </motion.div>
      </PopoverContent>
    </Popover>
  )
}
