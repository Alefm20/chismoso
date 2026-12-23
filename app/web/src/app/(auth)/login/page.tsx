import type { Metadata } from "next"
import { LoginForm } from "@/components/app/access/login-form"

export const metadata: Metadata = { title: "Entrar · VigIA" }

export default function LoginPage() {
  return <LoginForm />
}
