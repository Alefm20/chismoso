import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function ProductsPage() {
  return (
    <PagePlaceholder
      title="Productos"
      description="Tu catálogo: los productos que vendes y con los que se compara el mercado."
      features={[
        "Crear y editar productos y categorías",
        "Importar el catálogo desde Excel",
        "Ver cada producto frente al mercado",
      ]}
    />
  )
}
