import { planStatusLabel } from "@/components/assistant/plans/labels"
import { formatDateTime, STATUS_LABELS, typeLabel } from "./labels"

// Nombre de cada dato que guarda la memoria en `value`, y en el antes y después del
// historial. Lo que no está aquí no se enseña con su nombre interno: se avisa de que hay más.
const FIELD_LABELS: Record<string, string> = {
  label: "Texto",
  status: "Estado",
  type: "Tipo",
  value: "Detalles",
  reason: "Motivo",
  summary: "Resumen",
  description: "Descripción",
  notes: "Notas",
  contemplates: "Qué incluye",
  approvedAt: "Aprobado",
  finishedAt: "Terminado",
  steps: "Pasos",
  zone: "Zona",
  brands: "Marcas",
  hasDelivery: "Entrega a domicilio",
  warranty: "Garantía",
  paymentMethods: "Formas de pago",
  name: "Nombre",
  sku: "SKU",
  brand: "Marca",
  model: "Modelo",
  category: "Categoría",
  market: "Mercado",
  competitor: "Competencia",
  product: "Producto",
  price: "Precio",
  previousPrice: "Precio anterior",
  currency: "Moneda",
  changePercent: "Cambio (%)",
  observedAt: "Visto",
  date: "Fecha",
  source: "Fuente",
}
// Detalles de funcionamiento que no le dicen nada a la persona.
const HIDDEN = new Set(["proposedBy", "skill", "scope", "claudeCalls", "origin", "results"])

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
const isScalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v)

function scalarText(key: string, v: unknown): string {
  if (v === null || v === "") return "—"
  if (typeof v === "boolean") return v ? "Sí" : "No"
  const text = String(v)
  if (key === "type") return typeLabel(text)
  if (key === "status") return { ...planStatusLabel, ...STATUS_LABELS }[text] ?? "Otro"
  return ISO_DATE.test(text) ? formatDateTime(text) : text
}

const EMPTY = <p className="text-sm text-muted-foreground">Sin más detalles.</p>

export function ValueView({ value }: { value: unknown }) {
  if (value === null || value === undefined) return EMPTY
  if (isScalar(value)) return <p className="text-sm">{scalarText("", value)}</p>
  const all = Array.isArray(value) ? [] : Object.entries(value as object).filter(([k]) => !HIDDEN.has(k))
  const entries = all.filter(([k]) => Object.hasOwn(FIELD_LABELS, k))
  const more = Array.isArray(value) || all.length > entries.length
  if (entries.length === 0 && !more) return EMPTY
  return (
    <>
      {entries.length > 0 && (
        <dl className="grid grid-cols-[minmax(0,auto)_1fr] gap-x-3 gap-y-1 text-sm">
          {entries.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{FIELD_LABELS[k]}</dt>
              <dd className="min-w-0 break-words">
                {isScalar(v) ? (
                  scalarText(k, v)
                ) : Array.isArray(v) ? (
                  v.every(isScalar) ? v.map((x) => scalarText(k, x)).join(", ") || "—" : v.length
                ) : (
                  <ValueView value={v} />
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {more && <p className="text-xs text-muted-foreground">Hay más detalles que esta pantalla todavía no sabe enseñar.</p>}
    </>
  )
}
