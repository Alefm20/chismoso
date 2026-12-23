import { PagePlaceholder } from "@/components/app/page-placeholder"
import { PageGuard } from "@/components/app/access/page-guard"

export default function OffersPage() {
  return (
    <PageGuard permission="ofertas.ver">
      <PagePlaceholder
        title="Ofertas"
        description="Lo que publica cada competencia, con su precio actual y su historial."
        features={[
          "Buscar ofertas por producto o competencia",
          "Ver el historial de precios de una oferta",
          "Anotar una oferta vista fuera de la web",
        ]}
      />
    </PageGuard>
  )
}
