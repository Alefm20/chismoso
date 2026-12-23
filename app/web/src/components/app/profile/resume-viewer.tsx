"use client"

import { FileIcon, FileTextIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { ResumeDocument } from "@/lib/api/profile-types"

export function ResumeViewer({ resume }: { resume: ResumeDocument | null }) {
  if (!resume) {
    return (
      <Card className="h-full">
        <CardContent className="flex h-full flex-col items-center justify-center gap-2 py-16 text-center text-muted-foreground">
          <FileTextIcon className="size-8" />
          <p className="text-sm">Selecciona una versión para previsualizarla aquí.</p>
        </CardContent>
      </Card>
    )
  }

  if (resume.format !== "pdf") {
    return (
      <Card className="h-full">
        <CardContent className="flex h-full flex-col items-center justify-center gap-3 py-16 text-center">
          <FileIcon className="size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            No se puede previsualizar este formato ({resume.format.toUpperCase()}).
          </p>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<a href={`/api/profile/resume/${resume.id}/file`}>Descargar para verlo</a>}
          />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="h-full overflow-hidden">
      <iframe
        key={resume.id}
        src={`/api/profile/resume/${resume.id}/file?disposition=inline`}
        title={`CV v${resume.version}`}
        className="h-full min-h-[480px] w-full"
      />
    </Card>
  )
}
