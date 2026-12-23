"use client"

import { useId, useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  INTERVIEW_TYPE_LABEL,
  WARNING_TEXT,
  formToBody,
  interviewWarnings,
  isoToLocalInput,
  validateInterviewForm,
  type Interview,
  type InterviewFormErrors,
  type InterviewFormValues,
  type InterviewProposal,
  type InterviewType,
} from "@/lib/api/interview-types"
import { confirmProposal, createInterview, updateInterview } from "@/server-actions/interviews"

export interface ApplicationOption {
  id: string
  label: string
}

const TYPES = Object.keys(INTERVIEW_TYPE_LABEL) as InterviewType[]
const DEFAULT_ZONE = "Europe/Madrid"

function initialValues(opts: {
  interview?: Interview
  proposal?: InterviewProposal
  applicationId?: string
  personZone?: string
  initialStartLocal?: string
}): InterviewFormValues {
  const { interview: i, proposal: p } = opts
  const zone = i?.timeZone ?? p?.timeZone ?? opts.personZone ?? DEFAULT_ZONE
  const startsAt = i?.startsAt ?? p?.startsAt ?? null
  return {
    applicationId: i?.applicationId ?? opts.applicationId ?? p?.suggestedApplicationId ?? "",
    type: i?.type ?? p?.type ?? "VIDEO",
    startLocal: startsAt ? isoToLocalInput(startsAt, zone) : (opts.initialStartLocal ?? ""),
    timeZone: zone,
    durationMin: String(i?.durationMin ?? p?.durationMin ?? 60),
    meetingUrl: i?.meetingUrl ?? p?.meetingUrl ?? "",
    address: i?.address ?? p?.address ?? "",
    interviewerName: i?.interviewerName ?? p?.interviewerName ?? "",
    interviewerRole: i?.interviewerRole ?? "",
    interviewerEmail: i?.interviewerEmail ?? p?.interviewerEmail ?? "",
    round: i?.round ?? "",
    notes: i?.notes ?? "",
  }
}

interface FormProps {
  mode: "create" | "edit" | "confirm"
  applications: ApplicationOption[]
  interview?: Interview
  proposal?: InterviewProposal
  fixedApplicationId?: string
  personZone?: string
  // Fecha/hora inicial ("YYYY-MM-DDTHH:mm" en la zona de la persona) al crear.
  initialStartLocal?: string
  onClose: () => void
  onSaved?: (interview: Interview) => void
}

function InterviewForm({ mode, applications, interview, proposal, fixedApplicationId, personZone, initialStartLocal, onClose, onSaved }: FormProps) {
  const uid = useId()
  const [values, setValues] = useState(() => initialValues({ interview, proposal, applicationId: fixedApplicationId, personZone, initialStartLocal }))
  const [errors, setErrors] = useState<InterviewFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [otherCompany, setOtherCompany] = useState(false)
  const [pending, startTransition] = useTransition()

  // DONE solo edita notas (la API rechaza el resto).
  const onlyNotes = mode === "edit" && interview?.status === "DONE"
  const lockedApplication = mode === "edit" || Boolean(fixedApplicationId)
  const warnings = interviewWarnings({ type: values.type, meetingUrl: values.meetingUrl.trim(), address: values.address.trim() })
  const id = (k: string) => `${uid}-${k}`

  function set<K extends keyof InterviewFormValues>(k: K, v: InterviewFormValues[K]) {
    setValues((prev) => ({ ...prev, [k]: v }))
    setOtherCompany(false)
  }

  function submit(allowOtherCompany = false) {
    const errs = validateInterviewForm(values, { requireApplication: mode !== "edit", onlyNotes })
    setErrors(errs)
    setServerError(null)
    if (Object.keys(errs).length > 0) return
    startTransition(async () => {
      let res
      if (mode === "edit" && interview) {
        const body = onlyNotes ? { notes: values.notes.trim() || null } : formToBody(values, "edit")
        res = await updateInterview(interview.id, body)
      } else if (mode === "confirm" && proposal) {
        res = await confirmProposal(proposal.id, { ...formToBody(values, "create"), ...(allowOtherCompany ? { allowOtherCompany: true } : {}) })
        if ("otherCompany" in res && res.otherCompany) setOtherCompany(true)
      } else {
        res = await createInterview(formToBody(values, "create"))
      }
      if (res.error || !res.data) {
        setServerError(res.error ?? "Respuesta vacía")
        return
      }
      toast.success(mode === "edit" ? "Entrevista actualizada" : mode === "confirm" ? "Entrevista confirmada" : "Entrevista creada")
      onSaved?.(res.data)
      onClose()
    })
  }

  const fieldProps = (k: keyof InterviewFormValues) => ({
    id: id(k),
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": errors[k] ? `${id(k)}-err` : undefined,
  })
  const err = (k: keyof InterviewFormValues) =>
    errors[k] ? (
      <p id={`${id(k)}-err`} role="alert" className="text-xs text-destructive">
        {errors[k]}
      </p>
    ) : null
  const selectClass = "h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm disabled:opacity-50"

  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={id("applicationId")}>Candidatura</Label>
        <select
          {...fieldProps("applicationId")}
          className={selectClass}
          value={values.applicationId}
          disabled={lockedApplication || onlyNotes}
          onChange={(e) => set("applicationId", e.target.value)}
        >
          <option value="">Elige una candidatura…</option>
          {applications.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        {err("applicationId")}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={id("type")}>Tipo</Label>
          <select {...fieldProps("type")} className={selectClass} value={values.type} disabled={onlyNotes} onChange={(e) => set("type", e.target.value as InterviewType)}>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {INTERVIEW_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("durationMin")}>Duración (min)</Label>
          <Input {...fieldProps("durationMin")} type="number" inputMode="numeric" min={5} max={720} value={values.durationMin} disabled={onlyNotes} onChange={(e) => set("durationMin", e.target.value)} />
          {err("durationMin")}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("startLocal")}>Fecha y hora</Label>
          <Input {...fieldProps("startLocal")} type="datetime-local" value={values.startLocal} disabled={onlyNotes} onChange={(e) => set("startLocal", e.target.value)} />
          {err("startLocal")}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("timeZone")}>Zona horaria de la entrevista</Label>
          <Input {...fieldProps("timeZone")} list={id("zones")} value={values.timeZone} disabled={onlyNotes} onChange={(e) => set("timeZone", e.target.value)} />
          <datalist id={id("zones")}>
            {["Europe/Madrid", "Europe/London", "America/New_York", "America/Mexico_City", "America/Bogota", "America/Caracas", "America/Argentina/Buenos_Aires", "UTC"].map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          {err("timeZone")}
        </div>
      </div>

      {(values.type === "VIDEO" || values.type === "OTHER" || values.meetingUrl) && (
        <div className="space-y-1">
          <Label htmlFor={id("meetingUrl")}>Enlace de la videollamada</Label>
          <Input {...fieldProps("meetingUrl")} type="url" placeholder="https://" value={values.meetingUrl} disabled={onlyNotes} onChange={(e) => set("meetingUrl", e.target.value)} />
          {err("meetingUrl")}
        </div>
      )}
      {(values.type === "ONSITE" || values.type === "OTHER" || values.address) && (
        <div className="space-y-1">
          <Label htmlFor={id("address")}>Dirección</Label>
          <Input {...fieldProps("address")} value={values.address} disabled={onlyNotes} onChange={(e) => set("address", e.target.value)} />
          {err("address")}
        </div>
      )}
      {warnings.map((w) => (
        <p key={w} role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {WARNING_TEXT[w]}
        </p>
      ))}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={id("interviewerName")}>Entrevistador/a</Label>
          <Input {...fieldProps("interviewerName")} value={values.interviewerName} disabled={onlyNotes} onChange={(e) => set("interviewerName", e.target.value)} />
          {err("interviewerName")}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("interviewerRole")}>Cargo</Label>
          <Input {...fieldProps("interviewerRole")} value={values.interviewerRole} disabled={onlyNotes} onChange={(e) => set("interviewerRole", e.target.value)} />
          {err("interviewerRole")}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("interviewerEmail")}>Email (opcional)</Label>
          <Input {...fieldProps("interviewerEmail")} type="email" value={values.interviewerEmail} disabled={onlyNotes} onChange={(e) => set("interviewerEmail", e.target.value)} />
          {err("interviewerEmail")}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("round")}>Ronda</Label>
          <Input {...fieldProps("round")} placeholder="Técnica, RR. HH.…" value={values.round} disabled={onlyNotes} onChange={(e) => set("round", e.target.value)} />
          {err("round")}
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={id("notes")}>Notas</Label>
        <Textarea {...fieldProps("notes")} rows={3} value={values.notes} onChange={(e) => set("notes", e.target.value)} />
        {err("notes")}
      </div>

      {serverError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {serverError}
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancelar
        </Button>
        {otherCompany && (
          <Button type="button" variant="secondary" onClick={() => submit(true)} disabled={pending}>
            Confirmar igualmente
          </Button>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : mode === "confirm" ? "Confirmar entrevista" : mode === "edit" ? "Guardar cambios" : "Crear entrevista"}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function InterviewFormDialog({
  open,
  onOpenChange,
  ...rest
}: Omit<FormProps, "onClose"> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const title = rest.mode === "edit" ? "Editar entrevista" : rest.mode === "confirm" ? "Confirmar entrevista detectada" : "Nueva entrevista"
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {rest.mode === "confirm"
              ? "Revisa y corrige los datos extraídos del correo antes de confirmar. No se responde a la empresa."
              : rest.interview?.status === "DONE"
                ? "La entrevista ya está hecha: solo puedes editar las notas."
                : "La hora se guarda con la zona horaria de la entrevista."}
          </DialogDescription>
        </DialogHeader>
        <InterviewForm {...rest} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
