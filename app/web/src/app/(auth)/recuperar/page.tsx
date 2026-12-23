import type { Metadata } from "next"
import { RequestResetForm } from "@/components/app/access/request-reset-form"

export const metadata: Metadata = { title: "Recuperar la contraseña · Chismoso" }

export default function RequestResetPage() {
  return <RequestResetForm />
}
