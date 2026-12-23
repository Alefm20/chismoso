import { PagePlaceholder } from "@/components/app/page-placeholder"
import { PageGuard } from "@/components/app/access/page-guard"

export default function TioDominPage() {
  return (
    <PageGuard permission="tienda.ver">
      <PagePlaceholder
        title="Conexión TioDomin"
        description="La lectura diaria de los productos y precios de TioDomin. Solo lee: nunca escribe allí."
        features={[
          "Ver el estado de la conexión",
          "Unir los productos de TioDomin con tu catálogo",
        ]}
      />
    </PageGuard>
  )
}
