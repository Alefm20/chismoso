import { PageGuard } from "@/components/app/access/page-guard"
import { ProductsScreen } from "@/components/app/products/products-screen"

export default function ProductsPage() {
  return (
    <PageGuard permission="catalogo.ver">
      <ProductsScreen />
    </PageGuard>
  )
}
