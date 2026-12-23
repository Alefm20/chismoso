import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function OffersPage() {
  return (
    <PagePlaceholder
      title="Ofertas"
      description="Lo que publica cada competencia, con su precio actual y su historial."
      features={[
        "Buscar ofertas por producto o competencia",
        "Ver el historial de precios de una oferta",
        "Anotar una oferta vista fuera de la web",
      ]}
    />
  )
}
