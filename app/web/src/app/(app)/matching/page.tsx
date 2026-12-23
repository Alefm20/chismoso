import { PagePlaceholder } from "@/components/app/page-placeholder"
import { PageGuard } from "@/components/app/access/page-guard"

export default function MatchingPage() {
  return (
    <PageGuard permission="ofertas.editar">
      <PagePlaceholder
        title="Emparejar"
        description="Une cada oferta de la competencia con tu producto equivalente para poder comparar precios."
        features={[
          "Revisar las ofertas sin emparejar",
          "Aceptar o corregir las sugerencias",
        ]}
      />
    </PageGuard>
  )
}
