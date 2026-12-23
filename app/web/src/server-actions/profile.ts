"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { operations } from "@/lib/api/schema"
import type {
  PersonalPrefill,
  PersonalProfile,
  PersonalProfileInput,
  SignaturePreview,
  TechCategory,
  Technology,
} from "@/lib/api/profile-types"

type CreateFactInput =
  operations["FactsController_create"]["requestBody"]["content"]["application/json"]

export async function uploadResume(formData: FormData) {
  const file = formData.get("file")
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Selecciona un archivo" }
  }

  // El endpoint de subida es multipart; openapi-fetch no tipa bien ese
  // caso, así que se llama con fetch directo manteniendo la misma clave
  // de cliente que el resto de las llamadas tipadas.
  const body = new FormData()
  body.set("file", file)
  const res = await fetch(`${process.env.API_URL}/profile/resume`, {
    method: "POST",
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
    body,
  })
  if (!res.ok) {
    return { error: `No se pudo subir el CV (${res.status})` }
  }

  revalidatePath("/profile")
  return { error: null }
}

export async function deleteResume(id: string) {
  try {
    unwrap(await api.DELETE("/profile/resume/{id}", { params: { path: { id } } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/profile")
  return { error: null }
}

export async function reviewFact(
  id: string,
  decision: "CONFIRM" | "CORRECT" | "REJECT",
  content?: string,
) {
  try {
    unwrap(
      await api.PATCH("/profile/facts/{id}", {
        params: { path: { id } },
        body:
          decision === "CORRECT"
            ? { decision: "CORRECT", content: content ?? "" }
            : { decision },
      }),
    )
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/profile")
  return { error: null }
}

export async function deleteFact(id: string) {
  try {
    unwrap(await api.DELETE("/profile/facts/{id}", { params: { path: { id } } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/profile")
  return { error: null }
}

export async function createFact(input: CreateFactInput) {
  try {
    unwrap(await api.POST("/profile/facts", { body: input }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/profile")
  return { error: null }
}

export async function addTechnology(category: TechCategory, name: string) {
  try {
    const technology = unwrap<Technology>(
      await api.POST("/profile/technologies", {
        body: { category, name },
      }),
    )
    revalidatePath("/profile/stack")
    return { technology, error: null }
  } catch (err) {
    return { technology: null, error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
}

export async function saveSkills(technologyIds: string[]) {
  try {
    unwrap(await api.PUT("/profile/skills", { body: { technologyIds } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/profile/stack")
  return { error: null }
}

export async function updatePreferences(data: {
  positions?: string[]
  seniority?: string
  modality?: "REMOTE" | "HYBRID" | "ONSITE"
  locations?: string[]
  salaryMin?: number
  salaryMax?: number
  contractType?: string
  phone?: string
  email?: string
}, confirmFields: string[]) {
  try {
    unwrap(
      await api.PATCH("/profile/preferences", {
        body: { data, confirmFields },
      }),
    )
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/profile")
  return { error: null }
}

// PUT reemplaza el registro: siempre los 10 campos (vacío → null).
export async function updatePersonalProfile(input: PersonalProfileInput) {
  const result = await api.PUT("/profile/personal", { body: input })
  // El 400 no está documentado en OpenAPI (openapi-fetch tipa `error` como never):
  // el ZodValidationPipe devuelve `{ formErrors, fieldErrors }`.
  const error = (result as { error?: unknown }).error as
    | { fieldErrors?: Record<string, string[]> }
    | undefined
  if (error) {
    const fieldErrors = error.fieldErrors
    if (result.response.status === 400 && fieldErrors && Object.keys(fieldErrors).length > 0) {
      return { profile: null, error: "Revisa los campos marcados", fieldErrors }
    }
  }
  try {
    const profile = unwrap<PersonalProfile>(result)
    revalidatePath("/profile")
    return { profile, error: null, fieldErrors: null }
  } catch (err) {
    return {
      profile: null,
      error: err instanceof ApiError ? err.message : "Error inesperado",
      fieldErrors: null,
    }
  }
}

// No escribe: propuesta desde el CV maestro y las preferencias.
export async function prefillPersonalProfile() {
  try {
    const prefill = unwrap<PersonalPrefill>(await api.GET("/profile/personal/prefill"))
    return { prefill, error: null }
  } catch (err) {
    return { prefill: null, error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
}

// No escribe: firma renderizada con los valores (aún sin guardar) del formulario.
export async function previewSignature(input: PersonalProfileInput) {
  try {
    const preview = unwrap<SignaturePreview>(
      await api.POST("/profile/personal/preview", { body: input }),
    )
    return { preview, error: null }
  } catch (err) {
    return { preview: null, error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
}
