import { Suspense } from "react"
import { api, unwrap } from "@/lib/api/client"
import type {
  JobPreference,
  PersonalPrefill,
  PersonalProfile,
  ProfessionalFact,
  ResumeDocument,
} from "@/lib/api/profile-types"
import { ResumeSection } from "@/components/app/profile/tabs/resume-section"
import { FactsSection } from "@/components/app/profile/tabs/facts-section"
import { PersonalSection } from "@/components/app/profile/tabs/personal-section"
import { PreferencesSection } from "@/components/app/profile/tabs/preferences-section"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"

async function PerfilData({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const [{ tab }, resumes, facts, preferences, personal, prefill] = await Promise.all([
    searchParams,
    unwrap<ResumeDocument[]>(await api.GET("/profile/resume")),
    unwrap<ProfessionalFact[]>(await api.GET("/profile/facts")),
    api.GET("/profile/preferences").then((r) => (r.data ?? null) as JobPreference | null),
    unwrap<PersonalProfile>(await api.GET("/profile/personal")),
    // Solo para saber si hay CV maestro: el prefill no escribe nada.
    api
      .GET("/profile/personal/prefill")
      .then((r) => (r.data ?? null) as PersonalPrefill | null),
  ])

  return (
    <Tabs defaultValue={tab ?? "cv"}>
      <TabsList>
        <TabsTrigger value="cv">CV</TabsTrigger>
        <TabsTrigger value="hechos">
          Hechos {facts.length > 0 ? `(${facts.length})` : ""}
        </TabsTrigger>
        <TabsTrigger value="datos">Datos personales</TabsTrigger>
        <TabsTrigger value="preferencias">Preferencias</TabsTrigger>
      </TabsList>

      <TabsContent value="cv" reveal={false}>
        <ResumeSection resumes={resumes} />
      </TabsContent>

      <TabsContent value="hechos" reveal={false}>
        <FactsSection facts={facts} hasResume={resumes.length > 0} />
      </TabsContent>

      <TabsContent value="datos" reveal={false}>
        <PersonalSection
          profile={personal}
          hasMasterResume={prefill?.source.resumeMaster ?? false}
        />
      </TabsContent>

      <TabsContent value="preferencias" reveal={false}>
        <PreferencesSection preferences={preferences} hasResume={resumes.length > 0} />
      </TabsContent>
    </Tabs>
  )
}

export default function PerfilPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  return (
    <RevealGroup className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Perfil</h1>
        <p className="text-sm text-muted-foreground">
          CV y versiones, hechos extraídos con revisión humana antes de usarse, datos personales
          que firman tus correos y preferencias de empleo.
        </p>
      </div>

      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <PerfilData searchParams={searchParams} />
      </Suspense>
    </RevealGroup>
  )
}
