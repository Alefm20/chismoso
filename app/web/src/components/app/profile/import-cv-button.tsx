"use client"

import { UploadIcon } from "lucide-animated"
import { Button } from "@/components/ui/button"

export function ImportCvButton() {
  return (
    <Button variant="default" size="sm">
      <UploadIcon size={16} />
      Importar CV
    </Button>
  )
}
