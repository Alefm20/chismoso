import { PagePlaceholder } from "@/components/app/page-placeholder"

export default function CompetitorsPage() {
  return (
    <PagePlaceholder
      title="Competencias"
      description="Las tiendas cuyos precios sigues: sus productos, sus precios y sus canales."
      features={[
        "Agregar una competencia escribiendo su web",
        "Abrir la ficha de cada competencia",
        "Ver si su lectura diaria va bien",
      ]}
    />
  )
}
