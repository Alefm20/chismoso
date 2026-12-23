import { PageGuard } from "@/components/app/access/page-guard"
import { CategoriesScreen } from "@/components/app/products/categories-screen"

export default function CategoriesPage() {
  return (
    <PageGuard permission="catalogo.ver">
      <CategoriesScreen />
    </PageGuard>
  )
}
