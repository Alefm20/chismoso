import { PagePlaceholder } from "@/components/app/page-placeholder"
import { PageGuard } from "@/components/app/access/page-guard"

export default function CompetitorsPage() {
  return (
    <PageGuard permission="competidores.ver">
      <PagePlaceholder
        title="Competencias"
        description="Las tiendas cuyos precios sigues: sus productos, sus precios y sus canales."
        features={[
          "Agregar una competencia escribiendo su web",
          "Abrir la ficha de cada competencia",
          "Ver si su lectura diaria va bien",
        ]}
      />
    </PageGuard>
  )
}
