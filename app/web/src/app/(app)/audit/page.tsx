import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function AuditPage() {
  return (
    <PagePlaceholder
      title="Auditoría"
      description="El registro de quién hizo qué y cuándo: personas, agente y sistema."
      features={[
        "Buscar en el registro",
        "Ver qué cambió en cada acción",
      ]}
    />
  )
}
