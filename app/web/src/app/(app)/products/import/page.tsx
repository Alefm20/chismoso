import { PageGuard } from "@/components/app/access/page-guard"
import { ImportScreen } from "@/components/app/products/import-screen"

export default function ImportProductsPage() {
  return (
    <PageGuard permission="catalogo.editar">
      <ImportScreen />
    </PageGuard>
  )
}
