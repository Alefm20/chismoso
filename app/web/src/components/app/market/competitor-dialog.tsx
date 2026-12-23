"use client"
// Alta y edición de una competencia y de sus contactos.
import type { ReactElement } from "react"
import { TextField } from "@/components/ds/forms/fields"
import { webAddress } from "@/components/ds/market/source-link"
import { FormDialog, required, text, type FieldErrors } from "@/components/ds/screens/form-dialog"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Competitor, CompetitorInput, Contact, ContactInput } from "@/lib/api/market-types"
import { createCompetitor, createContact, updateCompetitor, updateContact } from "@/server-actions/market"
import { PHONE_NOTICE, splitList } from "./market-utils"
import { tellMasked } from "./offer-dialog"

/** Solo lo que cambió: así no se pisa lo que otra persona haya guardado entretanto. */
function changesIn<T extends object>(before: object, after: T): Partial<T> {
  const old = before as Record<string, unknown>
  return Object.fromEntries(Object.entries(after).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(old[k]))) as Partial<T>
}

export function CompetitorDialog({ competitor: c, trigger, onSaved }: { competitor?: Competitor; trigger: ReactElement; onSaved: (saved: Competitor) => void | Promise<void> }) {
  async function save(form: FormData) {
    const line = (key: string) => text(form, key) || null
    const input: CompetitorInput = {
      name: text(form, "name"), website: line("website"), province: line("province"), channels: splitList(text(form, "channels")), categories: splitList(text(form, "categories")), brands: splitList(text(form, "brands")),
      payment: line("payment"), delivery: line("delivery"), warranty: line("warranty"),
    }
    const changes = c ? changesIn(c, input) : input
    if (c && Object.keys(changes).length === 0) return
    const saved = unwrapAction(await (c ? updateCompetitor(c.id, changes) : createCompetitor(input)))
    tellMasked(saved, c ?? input)
    await onSaved(saved)
  }

  return (
    <FormDialog
      title={c ? "Editar competencia" : "Nueva competencia"}
      description="Una tienda o una persona que ofrece lo mismo que tú."
      successMessage={c ? "Competencia guardada" : "Competencia creada"}
      wide
      trigger={trigger}
      validate={(form): FieldErrors => ({ ...required(form, ["name"]), ...(text(form, "website") && !webAddress(text(form, "website")) ? { website: "Tiene que empezar por http:// o https://" } : {}) })}
      onSubmit={save}
    >
      {(errors) => (
        <>
          <p className="rounded-lg bg-muted p-3 text-sm">{PHONE_NOTICE} Los teléfonos van en «Contactos», dentro de su ficha.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField id="competitor-name" name="name" label="Nombre" defaultValue={c?.name} maxLength={200} autoComplete="off" error={errors.name} />
            <TextField id="competitor-province" name="province" label="Provincia" defaultValue={c?.province ?? ""} maxLength={80} autoComplete="off" error={errors.province} />
          </div>
          <TextField id="competitor-website" name="website" label="Web" type="url" placeholder="https://…" defaultValue={c?.website ?? ""} maxLength={500} autoComplete="off" error={errors.website} />
          <TextField id="competitor-channels" name="channels" label="Dónde vende" hint="Separado por comas: tienda, Revolico, grupo de Facebook…" defaultValue={c?.channels.join(", ")} autoComplete="off" error={errors.channels} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField id="competitor-categories" name="categories" label="Qué vende" hint="Separado por comas." defaultValue={c?.categories.join(", ")} autoComplete="off" error={errors.categories} />
            <TextField id="competitor-brands" name="brands" label="Marcas" hint="Separadas por comas." defaultValue={c?.brands.join(", ")} autoComplete="off" error={errors.brands} />
            <TextField id="competitor-payment" name="payment" label="Pago" defaultValue={c?.payment ?? ""} maxLength={300} autoComplete="off" error={errors.payment} />
            <TextField id="competitor-delivery" name="delivery" label="Entrega" defaultValue={c?.delivery ?? ""} maxLength={300} autoComplete="off" error={errors.delivery} />
            <TextField id="competitor-warranty" name="warranty" label="Garantía" defaultValue={c?.warranty ?? ""} maxLength={300} autoComplete="off" error={errors.warranty} />
          </div>
        </>
      )}
    </FormDialog>
  )
}

const FIELDS = ["name", "phone", "email"] as const

export function ContactDialog({ competitorId, contact, trigger, onSaved }: { competitorId: string; contact?: Contact; trigger: ReactElement; onSaved: () => void | Promise<void> }) {
  return (
    <FormDialog
      title={contact ? "Editar contacto" : "Añadir contacto"}
      description="Se guarda cifrado. Solo lo ve quien tiene el permiso para ver contactos, y cada consulta queda anotada en Auditoría."
      successMessage="Contacto guardado"
      trigger={trigger}
      validate={(form): FieldErrors => (FIELDS.some((k) => text(form, k)) ? {} : { name: "Escribe un nombre, un teléfono o un correo." })}
      onSubmit={async (form) => {
        const input: ContactInput = Object.fromEntries(FIELDS.map((k) => [k, text(form, k) || null]))
        const changes = contact ? changesIn(contact, input) : Object.fromEntries(Object.entries(input).filter(([, v]) => v !== null))
        if (Object.keys(changes).length === 0) return
        unwrapAction(await (contact ? updateContact(competitorId, contact.id, changes) : createContact(competitorId, changes)))
        await onSaved()
      }}
    >
      {(errors) => (
        <>
          <TextField id="contact-name" name="name" label="Nombre" defaultValue={contact?.name ?? ""} maxLength={200} autoComplete="off" error={errors.name} />
          <TextField id="contact-phone" name="phone" label="Teléfono" type="tel" defaultValue={contact?.phone ?? ""} maxLength={40} autoComplete="off" error={errors.phone} />
          <TextField id="contact-email" name="email" label="Correo" type="email" defaultValue={contact?.email ?? ""} maxLength={200} autoComplete="off" error={errors.email} />
        </>
      )}
    </FormDialog>
  )
}
