import { PagePlaceholder } from "@/components/app/page-placeholder"
import { PageGuard } from "@/components/app/access/page-guard"

export default function RatesPage() {
  return (
    <PageGuard permission="tasas.ver">
      <PagePlaceholder
        title="Tasas"
        description="Las tasas de cambio con las que se comparan los precios en distintas monedas."
        features={[
          "Consultar las tasas y su historial",
          "Registrar una tasa nueva",
          "Convertir un importe de una moneda a otra",
        ]}
      />
    </PageGuard>
  )
}
