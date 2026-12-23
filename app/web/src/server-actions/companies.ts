"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type {
  CompanyRelationship,
  CompanyTargetCertainty,
  CompanyTargetListItem,
  CompanyTargetStatus,
  CompanyType,
} from "@/lib/api/company-types"

type ActionResult = { error: string | null }

function errorMessage(err: unknown) {
  return err instanceof ApiError ? err.message : "Error inesperado"
}

export async function updateCompanyTargetCertainty(
  id: string,
  certainty: CompanyTargetCertainty,
): Promise<ActionResult> {
  return updateCompanyTarget(id, { certainty })
}

export async function updateCompanyTarget(
  id: string,
  patch: {
    certainty?: CompanyTargetCertainty
    status?: CompanyTargetStatus
    relationship?: CompanyRelationship
    priority?: number
    reason?: string
  },
): Promise<ActionResult> {
  try {
    unwrap(
      await api.PATCH("/company-targets/{id}", {
        params: { path: { id } },
        body: patch,
      }),
    )
  } catch (err) {
    return { error: errorMessage(err) }
  }
  revalidatePath("/companies")
  revalidatePath("/map")
  revalidatePath("/opportunities")
  return { error: null }
}

export interface ManualCompanyInput {
  name: string
  website?: string
  domain?: string
  linkedinUrl?: string
  type?: CompanyType
  industry?: string
  size?: string
  country?: string
  city?: string
  technologies?: string[]
  description?: string
  relationship: CompanyRelationship
  reason?: string
}

// Alta manual (DEC-042): la API reconcilia la empresa por dominio o nombre
// normalizado antes de crear una nueva, y crea el target con path MANUAL.
export async function createManualCompanyTarget(
  input: ManualCompanyInput,
): Promise<ActionResult> {
  const { relationship, reason, ...company } = input
  try {
    unwrap(
      await api.POST("/company-targets", {
        body: { company, relationship, reason, path: "MANUAL", discoveredBy: "MANUAL", priority: 0 },
      }),
    )
  } catch (err) {
    return { error: errorMessage(err) }
  }
  revalidatePath("/companies")
  revalidatePath("/map")
  return { error: null }
}

// Detalle completo de un target (contactos y señales) para el panel del mapa.
export async function getCompanyTarget(
  id: string,
): Promise<{ target: CompanyTargetListItem | null; error: string | null }> {
  try {
    const target = unwrap<CompanyTargetListItem>(
      await api.GET("/company-targets/{id}", { params: { path: { id } } }),
    )
    return { target, error: null }
  } catch (err) {
    return { target: null, error: errorMessage(err) }
  }
}
