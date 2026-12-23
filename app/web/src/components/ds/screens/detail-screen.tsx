"use client"
// Pantalla de detalle (ficha): volver, cabecera, pestañas con Tabs y
// bloques de datos en Card. Los valores ausentes se pintan como «—».
import Link from "next/link"
import type { ReactNode } from "react"
import { ArrowLeftIcon } from "lucide-react"
import { PageHeader } from "@/components/ds/states/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

export type DetailTab = { id: string; label: string; content: ReactNode }

/** Enlace para volver a la pantalla de la que cuelga esta. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
      <ArrowLeftIcon aria-hidden className="size-4" />
      {label}
    </Link>
  )
}

export function DetailScreen({
  backHref,
  backLabel,
  title,
  description,
  actions,
  tabs,
  defaultTab,
}: {
  backHref: string
  backLabel: string
  title: string
  description?: ReactNode
  actions?: ReactNode
  tabs: readonly DetailTab[]
  /** La que sale abierta; si no existe, la primera. */
  defaultTab?: string | null
}) {
  return (
    <div className="flex flex-col gap-4">
      <BackLink href={backHref} label={backLabel} />
      <PageHeader title={title} description={description} actions={actions} />
      <Tabs key={defaultTab ?? ""} defaultValue={(tabs.find((t) => t.id === defaultTab) ?? tabs[0])?.id}>
        <TabsList aria-label={`Secciones de ${title}`}>
          {tabs.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((t) => (
          <TabsContent key={t.id} value={t.id} className="pt-4">
            {t.content}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )
}

/** Bloque de datos: título y pares etiqueta → valor. */
export function InfoCard({ title, description, items, children }: { title: string; description?: ReactNode; items?: readonly { label: string; value?: ReactNode }[]; children?: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {items && (
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {items.map((i) => (
              <div key={i.label} className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted-foreground">{i.label}</dt>
                <dd className="text-sm">{i.value ?? "—"}</dd>
              </div>
            ))}
          </dl>
        )}
        {children}
      </CardContent>
    </Card>
  )
}
