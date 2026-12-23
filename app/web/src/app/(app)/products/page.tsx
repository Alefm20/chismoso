import { PagePlaceholder } from "@/components/app/page-placeholder"
import { PageGuard } from "@/components/app/access/page-guard"

export default function ProductsPage() {
  return (
    <PageGuard permission="catalogo.ver">
      <PagePlaceholder
        title="Productos"
        description="Tu catálogo: los productos que vendes y con los que se compara el mercado."
        features={[
          "Crear y editar productos y categorías",
          "Importar el catálogo desde Excel",
          "Ver cada producto frente al mercado",
        ]}
      />
    </PageGuard>
  )
}
