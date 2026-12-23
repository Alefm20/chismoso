import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function MatchingPage() {
  return (
    <PagePlaceholder
      title="Emparejar"
      description="Une cada oferta de la competencia con tu producto equivalente para poder comparar precios."
      features={[
        "Revisar las ofertas sin emparejar",
        "Aceptar o corregir las sugerencias",
      ]}
    />
  )
}
