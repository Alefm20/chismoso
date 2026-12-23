"use client"
// La muestra de una versión: lo que se leyó de verdad en la web, con los fallos de cada campo.
// Es lo que mira la persona antes de aprobar. Los textos son de la tienda y van como texto.
import { TriangleAlertIcon } from "lucide-react"
import { SourceLink, webAddress } from "@/components/ds/market/source-link"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { RecipeTest, SampleItem } from "@/lib/api/recipe-types"
import { formatZonedDateTime } from "@/lib/date"
import { CUBA, plural, priceText } from "@/components/app/market/market-utils"
import { errorText, FIELD_LABEL, fieldErrors, fieldReports, isMissing } from "./recipe-utils"

function Value({ item, field, children }: { item: SampleItem; field: keyof typeof FIELD_LABEL; children: string | null }) {
  const codes = [...new Set(fieldErrors(item, field).map((e) => e.code))]
  return (
    <span className="block whitespace-normal wrap-anywhere">
      {children?.trim() || (codes.length === 0 && <span className="text-muted-foreground">Falta</span>)}
      {codes.map((code) => (
        <span key={code} className="block text-xs text-destructive">
          {FIELD_LABEL[field]}: {errorText(code)}
        </span>
      ))}
    </span>
  )
}

export function RecipeSample({ test }: { test: RecipeTest }) {
  const reports = fieldReports(test.sample)
  // Los datos opcionales solo ocupan una columna si la tienda publica alguno.
  const extra = (["brand", "sku"] as const).filter((f) => test.sample.some((i) => !isMissing(i, f) || fieldErrors(i, f).length > 0))
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">
        Prueba del {formatZonedDateTime(test.createdAt, CUBA)}: {plural(test.found, "producto leído", "productos leídos")} en {plural(test.pagesRead, "página", "páginas")}, {test.withPrice} con precio y moneda.
        {test.skipped > 0 && ` ${plural(test.skipped, "no se pudo leer", "no se pudieron leer")}.`}
      </p>
      {test.sample.length > 0 &&
        (reports.length === 0 ? (
          <p>Todos los campos de la muestra se leyeron bien.</p>
        ) : (
          <ul aria-label="Fallos por campo" className="flex flex-col gap-2 rounded-lg bg-muted p-3">
            {reports.map((r) => (
              <li key={r.field} className="flex items-start gap-2">
                <TriangleAlertIcon aria-hidden className={r.blocks ? "mt-0.5 size-4 shrink-0 text-destructive" : "mt-0.5 size-4 shrink-0 text-muted-foreground"} />
                <span>
                  <span className="font-medium">
                    {FIELD_LABEL[r.field]}: falla en {r.affected} de {test.sample.length}.
                  </span>{" "}
                  {r.reasons.map((x) => `${x.text} (${x.count})`).join("; ")}.{r.blocks && " Impide aprobar."}
                </span>
              </li>
            ))}
          </ul>
        ))}
      {test.sample.length > 0 && (
        <Table stickyHeader density="compact" containerClassName="max-h-96 rounded-lg border" aria-label="Muestra de productos">
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-48">Producto</TableHead>
              <TableHead align="end" className="min-w-32">
                Precio
              </TableHead>
              <TableHead>Disponible</TableHead>
              {extra.map((f) => (
                <TableHead key={f}>{FIELD_LABEL[f]}</TableHead>
              ))}
              <TableHead>Enlace</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {test.sample.map((item, n) => (
              <TableRow key={`${n}-${item.url ?? ""}`}>
                <TableCell>
                  <Value item={item} field="title">
                    {item.title}
                  </Value>
                </TableCell>
                <TableCell align="end" className="tabular-nums">
                  <Value item={item} field="price">
                    {item.price && item.currency ? priceText(item.price, item.currency) : item.price}
                  </Value>
                  {(!item.currency || fieldErrors(item, "currency").length > 0) && (
                    <span className="block text-xs text-destructive">{fieldErrors(item, "currency").length > 0 ? `Moneda: ${errorText(fieldErrors(item, "currency")[0].code)}` : "Sin moneda"}</span>
                  )}
                </TableCell>
                <TableCell>
                  <Value item={item} field="availability">
                    {item.available === null ? "—" : item.available ? "Sí" : "No"}
                  </Value>
                </TableCell>
                {extra.map((f) => (
                  <TableCell key={f}>
                    <Value item={item} field={f}>
                      {item[f] ?? "—"}
                    </Value>
                  </TableCell>
                ))}
                <TableCell>{webAddress(item.url) ? <SourceLink name="Ver en la web" href={item.url} /> : <span className="text-xs text-destructive">Sin enlace</span>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {test.found > test.sample.length && test.sample.length > 0 && <p className="text-xs text-muted-foreground">Se enseñan {test.sample.length} de los {test.found} productos leídos en la prueba.</p>}
      {test.errors.length > 0 && (
        <ul aria-label="Avisos de la lectura" className="flex flex-col gap-1 text-xs text-muted-foreground">
          {test.errors.slice(0, 5).map((e, n) => (
            <li key={n} className="wrap-anywhere">
              {e.message}
              {e.status ? ` (${e.status})` : ""}
              {webAddress(e.url) && (
                <>
                  {" · "}
                  <SourceLink name="Página" href={e.url} />
                </>
              )}
            </li>
          ))}
          {test.errors.length > 5 && <li>Y {test.errors.length - 5} avisos más.</li>}
        </ul>
      )}
    </div>
  )
}
