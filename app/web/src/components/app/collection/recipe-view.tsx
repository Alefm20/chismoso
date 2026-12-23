"use client"
// Cómo se lee una web, en palabras: qué se lee, de dónde y cuándo. El JSON de la receta solo sale
// al pedir el detalle técnico. Sirve para la receta aprobada y para una por aprobar (S8-C).
import { useId, useState } from "react"
import { CodeIcon } from "lucide-react"
import { SourceLink } from "@/components/ds/market/source-link"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { formatAmount } from "@/lib/format"
import { hourText } from "./collection-labels"
import { readRecipe } from "./recipe-reader"

const MAX_PLACES = 10

function TechnicalDetail({ json }: { json: unknown }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <Button type="button" variant="outline" size="sm" className="w-fit" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <CodeIcon aria-hidden />
        {open ? "Ocultar detalle técnico" : "Ver detalle técnico"}
      </Button>
      {open && (
        <pre id={id} tabIndex={0} aria-label="Receta en JSON" className="max-h-96 overflow-auto rounded-lg border bg-muted p-3 text-xs">
          {JSON.stringify(json, null, 2)}
        </pre>
      )}
    </div>
  )
}

export function RecipeView({ json, dailyHour }: { json: unknown; /** Hora de Cuba; null: no se lee sola. */ dailyHour: number | null }) {
  const recipe = readRecipe(json)
  if (!recipe) {
    return (
      <InfoCard title="Cómo se lee" description="Esta receta no se puede explicar en palabras. Avisa a quien administra Chismoso.">
        <TechnicalDetail json={json} />
      </InfoCard>
    )
  }
  const rest = recipe.places.length - MAX_PLACES
  return (
    <div className="flex flex-col gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <InfoCard title="Qué lee" description="De cada producto. Sin los datos obligatorios, el producto se marca con error.">
          <ul aria-label="Datos que se leen" className="flex flex-col gap-2 text-sm">
            {recipe.fields.map((f) => (
              <li key={f.name} className="flex flex-wrap items-center gap-2">
                {f.name}
                {f.required && <Badge variant="secondary">Obligatorio</Badge>}
                {f.fixed && <span className="text-muted-foreground">siempre «{f.fixed}»: no se lee de la web</span>}
              </li>
            ))}
          </ul>
          {recipe.priceRange && (
            <p className="text-sm text-muted-foreground">
              Un precio fuera de {formatAmount(recipe.priceRange.min)} a {formatAmount(recipe.priceRange.max)} se toma por un error.
            </p>
          )}
        </InfoCard>
        <InfoCard title="De dónde" description={recipe.method}>
          <ul aria-label="Páginas por las que empieza" className="flex flex-col gap-2">
            {recipe.places.slice(0, MAX_PLACES).map((p, i) => (
              <li key={i}>
                <SourceLink name={p.name} href={p.url} />
              </li>
            ))}
          </ul>
          {rest > 0 && <p className="text-sm text-muted-foreground">Y {rest} más.</p>}
          <p className="text-sm">
            {recipe.paging} {recipe.opensDetail && "Después abre la ficha de cada producto."}
          </p>
        </InfoCard>
      </div>
      <InfoCard
        title="Cuándo y cuánto"
        items={[
          { label: "Lectura diaria", value: dailyHour === null ? "No se lee sola" : `A las ${hourText(dailyHour)}, hora de Cuba` },
          { label: "Espera entre páginas", value: recipe.delaySeconds === null ? undefined : `${recipe.delaySeconds} segundos` },
          { label: "Como mucho", value: [recipe.maxPages !== null && `${recipe.maxPages} páginas`, recipe.maxMinutes !== null && `${recipe.maxMinutes} minutos`].filter(Boolean).join(" o ") || undefined },
          { label: "Productos que espera encontrar", value: recipe.minItems === null ? undefined : `${recipe.minItems} o más` },
        ]}
      >
        <TechnicalDetail json={json} />
      </InfoCard>
    </div>
  )
}
