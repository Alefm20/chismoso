import type { Metadata } from "next"
import { AcceptInvitation, type InvitationPreview } from "@/components/app/access/accept-invitation"
import { RefreshError } from "@/components/app/access/refresh-error"
import { CODE_TEXT } from "@/lib/api/api-errors"
import { publicApi } from "@/lib/api/client"

export const metadata: Metadata = { title: "Aceptar la invitación · Chismoso", robots: "noindex" }

/** null: la API no responde, y el enlace puede seguir siendo bueno. */
async function readInvitation(token: string): Promise<InvitationPreview | null> {
  if (!token) return { problem: CODE_TEXT.INVITATION_INVALID }
  try {
    const { data, response } = await publicApi().GET("/auth/invitations/{token}", { params: { path: { token } } })
    if (response.status === 404) return { problem: CODE_TEXT.INVITATION_INVALID }
    if (!data) return null
    if (data.used) return { problem: CODE_TEXT.INVITATION_USED }
    if (data.expired) return { problem: CODE_TEXT.INVITATION_EXPIRED }
    return { invitation: data }
  } catch {
    return null
  }
}

export default async function InvitationPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const raw = (await searchParams).token
  const token = typeof raw === "string" ? raw : ""
  const preview = await readInvitation(token)
  if (!preview) return <RefreshError title="No hemos podido comprobar la invitación" description="Tu enlace no se ha gastado. Prueba otra vez en un momento." />
  return <AcceptInvitation token={token} preview={preview} />
}
