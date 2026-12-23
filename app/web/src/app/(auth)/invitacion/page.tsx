import type { Metadata } from "next"
import Link from "next/link"
import { AcceptInvitation, type Invitation } from "@/components/app/access/accept-invitation"
import { AuthCard, FormMessage } from "@/components/app/access/auth-form"
import { RefreshError } from "@/components/app/access/refresh-error"
import { CODE_TEXT } from "@/lib/api/api-errors"
import { publicApi } from "@/lib/api/client"

export const metadata: Metadata = { title: "Aceptar la invitación · Chismoso", robots: "noindex" }

type Preview = { invitation: Invitation } | { problem: string } | null

/** null: la API no responde, y el enlace puede seguir siendo bueno. */
async function readInvitation(token: string): Promise<Preview> {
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
  if ("invitation" in preview) return <AcceptInvitation token={token} invitation={preview.invitation} />
  return (
    <AuthCard title="Esta invitación no sirve">
      <div className="flex flex-col gap-4">
        <FormMessage error={preview.problem} />
        <Link href="/login" className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
          Ir a la entrada
        </Link>
      </div>
    </AuthCard>
  )
}
