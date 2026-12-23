"use client"
// Alta de una competencia con lectura diaria: nombre, web, qué interesa y a qué hora. Comprueba la
// web, crea la competencia y su canal y le encarga la receta al asistente. No se lee nada hasta
// que una persona aprueba la muestra (RecipeVersions).
import { useRef, useState, type ReactElement } from "react"
import { SelectField, TextField } from "@/components/ds/forms/fields"
import { webAddress } from "@/components/ds/market/source-link"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { FormDialog, required, text, type FieldErrors } from "@/components/ds/screens/form-dialog"
import { ApiError, unwrapAction, type ActionResult } from "@/lib/api/api-errors"
import type { ReadingChannel, WebCheck } from "@/lib/api/recipe-types"
import { createCompetitor } from "@/server-actions/market"
import { checkWeb, createReadingChannel } from "@/server-actions/recipes"
import { splitList } from "@/components/app/market/market-utils"
import { useReadingAssistant } from "./ask-assistant"
import { HOUR_OPTIONS } from "./collection-labels"
import { DEFAULT_HOUR } from "./recipe-versions"

/** La web ha dicho que no: repetir no cambia nada y no se intenta de otra forma. */
const FINAL = ["ROBOTS", "BLOCKED", "DENIED_SITE", "SITE_BLOCKED_TODAY"]
const NOT_WEB = "Escribe la dirección entera, con http:// o https://"

type Check = { url: string; result: ActionResult<WebCheck> | null }

/** Los permisos que hacen falta para el alta; con `existing`, solo para ponerle la lectura. */
export function useCanAddReading(existing = false) {
  const { can } = usePermissions()
  return can("canales.gestionar") && (existing || can("competidores.editar"))
}

export type AddedReading = { competitorId: string; channel: ReadingChannel }

export function AddCompetitorFlow({
  competitor,
  trigger,
  onAdded,
}: {
  /** Ya existe: solo se le pone la lectura de su web. */
  competitor?: { id: string; name: string; website: string | null }
  trigger: ReactElement
  onAdded: (added: AddedReading) => void | Promise<void>
}) {
  const allowed = useCanAddReading(Boolean(competitor))
  const assistant = useReadingAssistant()
  const [check, setCheck] = useState<Check | null>(null)
  const asked = useRef<{ url: string; answer: Promise<ActionResult<WebCheck>> } | null>(null)
  // Si falla el canal y se repite, no se crea la competencia dos veces.
  const created = useRef<{ name: string; id: string } | null>(null)
  if (!allowed) return null

  /** Cada dirección se abre una sola vez, salvo que el fallo fuera pasajero. */
  function verify(url: string): Promise<ActionResult<WebCheck>> {
    if (asked.current?.url === url) return asked.current.answer
    setCheck({ url, result: null })
    const answer = checkWeb(url)
      .catch((): ActionResult<WebCheck> => ({ data: null, error: "No se pudo comprobar la web. Prueba otra vez." }))
      .then((result) => {
        if (asked.current?.answer !== answer) return result
        setCheck({ url, result })
        if (result.error !== null && !FINAL.includes(result.code ?? "")) asked.current = null
        return result
      })
    asked.current = { url, answer }
    return answer
  }

  async function save(form: FormData) {
    const [name, url, only] = [competitor?.name ?? text(form, "name"), text(form, "url"), text(form, "only")]
    const web = await verify(url)
    if (web.error !== null) throw new ApiError(web.status ?? 0, "No se ha creado nada: la web no se puede leer.", null, web.code, { url: web.error })
    let competitorId = competitor?.id
    if (!competitorId) {
      if (created.current?.name !== name) created.current = { name, id: unwrapAction(await createCompetitor({ name, website: url, categories: splitList(only) })).id }
      competitorId = created.current.id
    }
    const result = await createReadingChannel({ url, name, competitorId, dailyHour: Number(text(form, "dailyHour")) })
    if (result.error !== null) {
      const saved = competitor ? "" : " La competencia sí se ha creado; al repetir no se duplica."
      throw new ApiError(result.status ?? 0, `${result.error}${saved}`, null, result.code, result.fieldErrors)
    }
    created.current = null
    if (assistant.allowed) assistant.ask({ channelId: result.data.id, url, only })
    await onAdded({ competitorId, channel: result.data })
  }

  return (
    <FormDialog
      title={competitor ? `Leer la web de ${competitor.name}` : "Agregar competencia con su web"}
      description="El asistente aprende a leer la web y prepara una muestra. No se guarda ningún precio hasta que una persona la apruebe."
      submitLabel={competitor ? "Preparar la lectura" : "Agregar"}
      successMessage={competitor ? "Lectura creada" : "Competencia agregada"}
      trigger={trigger}
      onOpenChange={(open) => {
        if (open) return
        setCheck(null)
        asked.current = null
      }}
      validate={(form): FieldErrors => ({
        ...required(form, competitor ? ["url"] : ["name", "url"]),
        ...(text(form, "url") && !webAddress(text(form, "url")) ? { url: NOT_WEB } : {}),
      })}
      onSubmit={save}
    >
      {(errors) => (
        <>
          {!competitor && <TextField id="flow-name" name="name" label="Nombre" maxLength={200} autoComplete="off" error={errors.name} />}
          <TextField
            id="flow-url"
            name="url"
            label="Web"
            type="url"
            placeholder="https://…"
            hint="Mejor la página donde salen sus productos con precio."
            defaultValue={competitor?.website ?? ""}
            maxLength={500}
            autoComplete="off"
            error={errors.url ?? (check?.result?.error || undefined)}
            onChange={() => {
              if (!check) return
              setCheck(null)
              asked.current = null
            }}
            onBlur={(e) => {
              const url = e.target.value.trim()
              if (webAddress(url)) void verify(url)
            }}
          />
          {check && !check.result && (
            <p role="status" className="text-sm text-muted-foreground">
              Comprobando si la web se puede leer. Puede tardar un poco…
            </p>
          )}
          {check?.result?.data && (
            <p role="status" className="text-sm">
              Se puede leer: {check.result.data.title || check.result.data.host}.{!check.result.data.hasPrices && " En esta página no se ven precios. Si hay otra con los productos, pon esa."}
            </p>
          )}
          <TextField id="flow-only" name="only" label="Qué te interesa de lo que vende" hint="Opcional, separado por comas: paneles, inversores… Vacío, todo." maxLength={300} autoComplete="off" error={errors.categories} />
          <SelectField id="flow-hour" name="dailyHour" label="Hora de la lectura diaria (Cuba)" options={HOUR_OPTIONS} defaultValue={String(DEFAULT_HOUR)} error={errors.dailyHour} />
          {!assistant.allowed ? (
            <p className="text-sm text-muted-foreground">Tu rol no puede usar el asistente: quien lo tenga podrá preparar la muestra desde la ficha.</p>
          ) : (
            assistant.running && <p className="text-sm text-muted-foreground">El asistente está con otra cosa. Cuando termine, pídele la muestra desde la ficha.</p>
          )}
        </>
      )}
    </FormDialog>
  )
}
