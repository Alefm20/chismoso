import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function MarketPage() {
  return (
    <PagePlaceholder
      title="Estudio de mercado"
      description="Qué se ofrece en el mercado, a qué precio y cómo va cambiando."
      features={[
        "Ver qué productos ofrece más la competencia",
        "Seguir la tendencia de los precios",
        "Comparar tus productos con el mercado",
      ]}
    />
  )
}
