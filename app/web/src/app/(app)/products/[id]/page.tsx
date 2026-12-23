import { PageGuard } from "@/components/app/access/page-guard"
import { ProductDetail } from "@/components/app/products/product-detail"

export default function ProductPage() {
  return (
    <PageGuard permission="catalogo.ver">
      <ProductDetail />
    </PageGuard>
  )
}
