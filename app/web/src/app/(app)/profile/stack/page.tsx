import { Suspense } from "react"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { api, unwrap } from "@/lib/api/client"
import type { CandidateSkill, Technology } from "@/lib/api/profile-types"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { TechnologyStackForm } from "@/components/app/profile/technology-stack-form"
import { HeaderAction } from "@/components/app/header/header-slots"
import { ImportCvButton } from "@/components/app/profile/import-cv-button"
import { RevealGroup } from "@/components/ui/reveal"

async function TechnologyStackData() {
  const [technologies, skills, suggestedIds] = await Promise.all([
    unwrap<Technology[]>(await api.GET("/profile/technologies")),
    unwrap<CandidateSkill[]>(await api.GET("/profile/skills")),
    unwrap<string[]>(await api.GET("/profile/skills/suggestions")),
  ])

  return (
    <TechnologyStackForm
      technologies={technologies}
      selectedIds={skills.map((s) => s.technologyId)}
      suggestedIds={suggestedIds}
    />
  )
}

export default function TechnologyStackPage() {
  return (
    <>
      {/* HeaderAction va al header: fuera del escalonado */}
      <HeaderAction>
        <ImportCvButton />
      </HeaderAction>

      <RevealGroup className="space-y-6">

        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href="/profile" />}>
            <ArrowLeftIcon />
          </Button>
          <div>
            <h1 className="text-2xl font-bold">Stack tecnológico</h1>
            <p className="text-sm text-muted-foreground">
              Marca las tecnologías que dominas, agrupadas por categoría. Las sugeridas desde tu CV
              más reciente ya aparecen marcadas.
            </p>
          </div>
        </div>

        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <TechnologyStackData />
        </Suspense>
      </RevealGroup>
    </>
  )
}
