"use client"
// Estado del lector con navegador, que es opcional: conectado, sin configurar o caído. Se instala
// en el servidor; desde aquí solo se mira.
import { RotateCwIcon } from "lucide-react"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { BrowserReaderStatus } from "@/lib/api/collection-types"
import { getBrowserReaderStatus } from "@/server-actions/collection"

const STATUS = {
  CONECTADO: { label: "Conectado", variant: "secondary", text: "Listo para leer las tiendas que lo necesitan." },
  SIN_CONFIGURAR: {
    label: "Sin configurar",
    variant: "outline",
    text: "No está instalado, o faltan su dirección o su clave en el servidor. Las demás tiendas se leen igual. Si alguna lo necesita, pide a quien lleva el servidor que siga la guía infra/maxun/README.md.",
  },
  CAIDO: {
    label: "Caído",
    variant: "destructive",
    text: "Está configurado, pero no contesta bien o no acepta la clave. Mientras tanto no se leen las tiendas que lo necesitan, y sus ofertas no se dan por agotadas. Avisa a quien lleva el servidor.",
  },
} as const satisfies Record<BrowserReaderStatus, unknown>

export function BrowserReaderSection() {
  const query = useApiQuery(async () => unwrapAction(await getBrowserReaderStatus()).status)
  const state = query.data && STATUS[query.data]
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Lector con navegador</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">Es opcional. Sirve para las tiendas que solo enseñan sus precios al abrirlas en un navegador.</p>
        {query.status === 403 ? (
          <NoPermission action={null} />
        ) : query.error ? (
          <ErrorState title="No se pudo comprobar" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
        ) : !state ? (
          <LoadingState rows={2} label="Comprobando el lector con navegador" />
        ) : (
          <>
            <div role="status" className="space-y-2 text-sm">
              <p>
                Estado: <Badge variant={state.variant}>{state.label}</Badge>
              </p>
              <p>{state.text}</p>
            </div>
            <Button variant="outline" disabled={query.loading} onClick={() => void query.reload()}>
              <RotateCwIcon aria-hidden />
              {query.loading ? "Comprobando…" : "Comprobar otra vez"}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  )
}
