import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function UsersPage() {
  return (
    <PagePlaceholder
      title="Usuarios"
      description="Las personas que entran en Chismoso."
      features={[
        "Invitar a una persona",
        "Desactivar una cuenta",
        "Cambiar el rol de cada persona",
      ]}
    />
  )
}
