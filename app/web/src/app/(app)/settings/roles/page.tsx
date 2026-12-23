import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function RolesPage() {
  return (
    <PagePlaceholder
      title="Roles"
      description="Qué puede ver y hacer cada tipo de usuario."
      features={[
        "Consultar los permisos de cada rol",
        "Crear roles propios",
        "Cambiar los permisos de un rol",
      ]}
    />
  )
}
