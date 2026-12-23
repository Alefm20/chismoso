import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function TioDominPage() {
  return (
    <PagePlaceholder
      title="Conexión TioDomin"
      description="La lectura diaria de los productos y precios de TioDomin. Solo lee: nunca escribe allí."
      features={[
        "Ver el estado de la conexión",
        "Unir los productos de TioDomin con tu catálogo",
      ]}
    />
  )
}
