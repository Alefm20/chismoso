import type { Metadata } from "next"
import { ConfirmResetForm } from "@/components/app/access/confirm-reset-form"

export const metadata: Metadata = { title: "Elige otra contraseña · Chismoso", robots: "noindex" }

export default async function ConfirmResetPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams
  return <ConfirmResetForm token={typeof token === "string" ? token : ""} />
}
