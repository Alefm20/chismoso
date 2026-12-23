import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function CollectionPage() {
  return (
    <PagePlaceholder
      title="Recogida de precios"
      description="La lectura diaria de los sitios de la competencia."
      features={[
        "Ver qué sitios se leen y cuándo",
        "Lanzar una lectura cuando la necesites",
        "Aprobar cómo se lee cada sitio",
      ]}
    />
  )
}
