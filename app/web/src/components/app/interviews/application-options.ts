import type { Application } from "@/lib/api/application-types"
import type { ApplicationOption } from "./interview-form-dialog"

const ACTIVE_LABEL: Record<string, string> = { REJECTED: "rechazada", NO_RESPONSE: "sin respuesta", WITHDRAWN: "retirada" }

export function applicationOptions(applications: Application[]): ApplicationOption[] {
  return applications.map((a) => {
    const base = a.jobOpportunity
      ? `${a.jobOpportunity.company.name} · ${a.jobOpportunity.title}`
      : (a.companyTarget?.company.name ?? "Candidatura")
    const extra = ACTIVE_LABEL[a.stage]
    return { id: a.id, label: extra ? `${base} (${extra})` : base }
  })
}
