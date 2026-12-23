import { PagePlaceholder } from "@/components/app/page-placeholder"
import { PageGuard } from "@/components/app/access/page-guard"

export default function MarketPage() {
  return (
    <PageGuard permission="estudio.ver">
      <PagePlaceholder
        title="Estudio de mercado"
        description="Qué se ofrece en el mercado, a qué precio y cómo va cambiando."
        features={[
          "Ver qué productos ofrece más la competencia",
          "Seguir la tendencia de los precios",
          "Comparar tus productos con el mercado",
        ]}
      />
    </PageGuard>
  )
}
