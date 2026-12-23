import { PagePlaceholder } from "@/components/app/page-placeholder"
import { PageGuard } from "@/components/app/access/page-guard"

export default function CollectionPage() {
  return (
    <PageGuard permission="canales.ver">
      <PagePlaceholder
        title="Recogida de precios"
        description="La lectura diaria de los sitios de la competencia."
        features={[
          "Ver qué sitios se leen y cuándo",
          "Lanzar una lectura cuando la necesites",
          "Aprobar cómo se lee cada sitio",
        ]}
      />
    </PageGuard>
  )
}
