import { Package } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DataCard } from "./data-card";
import type { ProductBlock } from "./market-blocks";

export function ProductCard({ product: p }: { product: ProductBlock }) {
  return (
    <DataCard
      Icon={Package}
      kind="Producto nuestro"
      title={p.name}
      badges={p.archived && <Badge variant="outline">Archivado</Badge>}
      facts={[
        ["SKU", p.sku],
        ["Existencias", p.stock],
        ["Marca y modelo", p.model?.name ?? "Sin indicar: no se puede comparar con el mercado"],
        ["Categoría", p.model && [p.model.type, p.model.category].filter(Boolean).join(" › ")],
        ["Medida para comparar", p.model?.comparable],
      ]}
      link={{ href: `/products/${p.id}`, label: "Ver el producto", permission: "catalogo.ver" }}
    />
  );
}
