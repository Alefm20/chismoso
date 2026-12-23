"use client"
// Anotar una oferta vista a mano, poner otro precio y cambiar sus datos.
import { useRef, useState, type ReactElement } from "react"
import { toast } from "sonner"
import { SelectField, SwitchField, TextAreaField, TextField } from "@/components/ds/forms/fields"
import { MoneyInput, readMoney } from "@/components/ds/forms/money-input"
import type { ProductOption } from "@/components/ds/forms/product-picker"
import { webAddress } from "@/components/ds/market/source-link"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { FormDialog, required, text, type FieldErrors } from "@/components/ds/screens/form-dialog"
import { ApiError, unwrapAction } from "@/lib/api/api-errors"
import type { Channel, Offer, OfferDetail, OfferInput, OfferUpdated } from "@/lib/api/market-types"
import { createChannel, createOffer, updateOffer } from "@/server-actions/market"
import { CompetitorPicker } from "./market-parts"
import { CONFIDENCE_OPTIONS, cubaToday, PHONE_NOTICE } from "./market-utils"

const OTHER = "__otro__"
const NOT_SET = "__sin_indicar__"
const CONDITIONS = [
  { value: NOT_SET, label: "Sin indicar" },
  { value: "Nuevo", label: "Nuevo" },
  { value: "Usado", label: "Usado" },
]
const KINDS = [
  { value: "OFERTA", label: "Una oferta" },
  { value: "SOLICITUD", label: "Alguien que lo quiere comprar" },
]

/** El error de un importe: mal escrito, cero o, si hace falta, vacío. */
function priceError(form: FormData, needed: boolean): string | null {
  const { money, error } = readMoney(form, "price")
  if (error) return error
  if (!money) return needed ? "Campo obligatorio" : null
  return money.amount === "0" ? "Tiene que ser mayor que cero." : null
}

/** Si la API tapó un teléfono que se escribió en un texto, se dice. */
export function tellMasked(saved: object, sent: object) {
  if (JSON.stringify(saved).includes("[teléfono]") && !JSON.stringify(sent).includes("[teléfono]")) toast.info("Había un teléfono escrito en un texto: se guardó como «[teléfono]».")
}

const PhoneNotice = () => <p className="rounded-lg bg-muted p-3 text-sm">{PHONE_NOTICE}</p>

export function NewOfferDialog({ channels, competitor, trigger, onSaved }: { channels: readonly Channel[]; competitor?: ProductOption; trigger: ReactElement; onSaved: (saved: OfferDetail) => void | Promise<void> }) {
  const { can } = usePermissions()
  const [channelId, setChannelId] = useState<string | null>(null)
  const [seller, setSeller] = useState<ProductOption | null>(competitor ?? null)
  // Si la oferta falla después de crear su canal, al repetir se usa el mismo.
  const created = useRef<{ name: string; id: string } | null>(null)
  const channel = channelId ?? (channels.length ? null : OTHER)

  async function channelFor(name: string) {
    const known = channels.find((c) => c.name.toLowerCase() === name.toLowerCase())
    if (known) return known.id
    if (created.current?.name !== name) created.current = { name, id: unwrapAction(await createChannel({ name })).id }
    return created.current.id
  }

  async function save(form: FormData) {
    const { money } = readMoney(form, "price")
    const optional = (key: "brand" | "sku" | "province" | "url" | "note" | "sellerName" | "sellerPhone" | "date") => (text(form, key) ? { [key]: text(form, key) } : {})
    const condition = text(form, "condition")
    const input: OfferInput = {
      channelId: channel === OTHER ? await channelFor(text(form, "channelName")) : channel!,
      title: text(form, "title"),
      kind: text(form, "kind") as Offer["kind"],
      itemType: "PRODUCTO",
      ...(seller && { competitorId: seller.id }),
      ...(money && { price: money.amount, currency: money.currency }),
      ...(condition && condition !== NOT_SET && { condition }),
      ...optional("date"), ...optional("brand"), ...optional("sku"), ...optional("province"), ...optional("url"), ...optional("note"), ...optional("sellerName"), ...optional("sellerPhone"),
    }
    let saved: OfferDetail
    try {
      saved = unwrapAction(await createOffer(input))
    } catch (err) {
      if (err instanceof ApiError && err.code === "CONTACTS_NOT_CONFIGURED") throw new ApiError(err.status, `${err.message} Borra el nombre y el teléfono de quien vende para guardar la oferta sin ellos.`, null, err.code)
      throw err
    }
    tellMasked(saved, input)
    await onSaved(saved)
  }

  return (
    <FormDialog
      title="Nueva oferta"
      description="Un precio que has visto fuera de lo que se lee solo. Es lo que se pide, no lo que se vende."
      successMessage="Oferta anotada"
      wide
      trigger={trigger}
      onOpenChange={() => {
        setChannelId(null)
        setSeller(competitor ?? null)
        created.current = null
      }}
      validate={(form) => {
        const price = priceError(form, false)
        const errors: FieldErrors = { ...required(form, ["title"]), ...(price ? { price } : {}) }
        if (!channel) errors.channelId = "Campo obligatorio"
        if (channel === OTHER) Object.assign(errors, required(form, ["channelName"]))
        if (text(form, "url") && !webAddress(text(form, "url"))) errors.url = "Tiene que empezar por http:// o https://"
        return errors
      }}
      onSubmit={save}
    >
      {(errors) => (
        <>
          <PhoneNotice />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField id="offer-channel" label="Dónde se vio" options={[...channels.map((c) => ({ value: c.id, label: c.name })), { value: OTHER, label: "Otro sitio" }]} value={channel} onValueChange={setChannelId} error={errors.channelId} />
            {channel === OTHER && <TextField id="offer-channel-name" name="channelName" label="Nombre del sitio" maxLength={120} autoComplete="off" error={errors.channelName} />}
            <SelectField id="offer-kind" name="kind" label="Qué es" options={KINDS} defaultValue="OFERTA" error={errors.kind} />
          </div>
          <TextField id="offer-title" name="title" label="Producto" hint="Como lo anuncian, con su marca y modelo si los dice." maxLength={300} autoComplete="off" error={errors.title} />
          <div className="grid gap-4 sm:grid-cols-2">
            <MoneyInput id="offer-price" name="price" label="Precio" hint="Vacío si no lo dice." error={errors.price ?? errors.currency} />
            <TextField id="offer-date" name="date" label="Qué día se vio" type="date" defaultValue={cubaToday()} max={cubaToday()} error={errors.date} />
            <SelectField id="offer-condition" name="condition" label="Estado" options={CONDITIONS} defaultValue={NOT_SET} error={errors.condition} />
            <TextField id="offer-province" name="province" label="Provincia" maxLength={120} autoComplete="off" error={errors.province} />
            <TextField id="offer-brand" name="brand" label="Marca" maxLength={80} autoComplete="off" error={errors.brand} />
            <TextField id="offer-sku" name="sku" label="Modelo o referencia" maxLength={120} autoComplete="off" error={errors.sku} />
          </div>
          <TextField id="offer-url" name="url" label="Enlace" type="url" placeholder="https://…" maxLength={1000} autoComplete="off" error={errors.url} />
          <TextAreaField id="offer-note" name="note" label="Nota" maxLength={1000} error={errors.note} />
          {can("competidores.ver") && <CompetitorPicker id="offer-competitor" label="Competencia" hint="Si es una tienda que sigues." value={seller} onChange={setSeller} disabled={Boolean(competitor)} error={errors.competitorId} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField id="offer-seller" name="sellerName" label="Nombre de quien vende" hint="Se guarda cifrado." maxLength={200} autoComplete="off" error={errors.sellerName} />
            <TextField id="offer-phone" name="sellerPhone" label="Teléfono de quien vende" hint="Se guarda cifrado." type="tel" maxLength={40} autoComplete="off" error={errors.sellerPhone} />
          </div>
        </>
      )}
    </FormDialog>
  )
}

/** Un precio nuevo, o la corrección de uno. La moneda se envía siempre. `onSaved` recibe también la fecha que se puso. */
export function OfferPriceDialog({ offer, trigger, onSaved }: { offer: Offer; trigger: ReactElement; onSaved: (saved: OfferUpdated, day: string) => void | Promise<void> }) {
  return (
    <FormDialog
      title="Poner otro precio"
      description="El historial no se borra. Si la fecha es anterior a la última vez que se vio la oferta, el precio vigente no cambia."
      successMessage={null}
      trigger={trigger}
      validate={(form) => {
        const price = priceError(form, true)
        return { ...required(form, ["date"]), ...(price ? { price } : {}) }
      }}
      onSubmit={async (form) => {
        const { amount, currency } = readMoney(form, "price").money!
        const date = text(form, "date")
        await onSaved(unwrapAction(await updateOffer(offer.id, { price: amount, currency, date })), date)
      }}
    >
      {(errors) => (
        <>
          <MoneyInput id="price-amount" name="price" label="Precio" defaultValue={offer.price && offer.currency ? { amount: offer.price, currency: offer.currency } : null} error={errors.price ?? errors.currency} />
          <TextField id="price-date" name="date" label="Fecha en que se vio" type="date" defaultValue={cubaToday()} max={cubaToday()} error={errors.date} />
        </>
      )}
    </FormDialog>
  )
}

export function EditOfferDialog({ offer, trigger, onSaved }: { offer: Offer; trigger: ReactElement; onSaved: () => void | Promise<void> }) {
  return (
    <FormDialog
      title="Editar la oferta"
      description="Las dudosas y las agotadas se siguen viendo, pero no cuentan al comparar."
      successMessage="Oferta guardada"
      trigger={trigger}
      onSubmit={async (form) => {
        const input = { confidence: text(form, "confidence") as Offer["confidence"], available: form.get("available") !== null, note: text(form, "note") || null }
        tellMasked({ note: unwrapAction(await updateOffer(offer.id, input)).note }, input)
        await onSaved()
      }}
    >
      {(errors) => (
        <>
          <SelectField id="edit-confidence" name="confidence" label="Confianza" options={CONFIDENCE_OPTIONS} defaultValue={offer.confidence} error={errors.confidence} />
          <SwitchField id="edit-available" name="available" label="Disponible" hint="Quítalo si se agotó o retiraron el anuncio." defaultChecked={offer.available} />
          <TextAreaField id="edit-note" name="note" label="Nota" defaultValue={offer.note ?? ""} maxLength={1000} error={errors.note} />
          <PhoneNotice />
        </>
      )}
    </FormDialog>
  )
}
