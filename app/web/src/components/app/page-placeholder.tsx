import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

function PagePlaceholder({
  title,
  description,
  requirements,
  components,
}: {
  title: string
  description: string
  requirements: string[]
  components: string[]
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Requisitos que cubre</CardTitle>
          <CardDescription>Project KG</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-1.5">
          {requirements.map((req) => (
            <Badge key={req} variant="outline">
              {req}
            </Badge>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Componentes que consumirá</CardTitle>
          <CardDescription>Design system (findwork-web)</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-1.5">
          {components.map((component) => (
            <Badge key={component} variant="secondary">
              {component}
            </Badge>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

export { PagePlaceholder }
