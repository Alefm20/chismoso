"use client"

import { useRouter, useSearchParams } from "next/navigation"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const certaintyOptions = [
  { value: "VERIFIED_VACANCY", label: "Vigente verificada" },
  { value: "OUTDATED", label: "Desactualizada" },
  { value: "INSUFFICIENT_INFO", label: "Información insuficiente" },
]

const lifecycleOptions = [
  { value: "DETECTED", label: "Detectada" },
  { value: "NORMALIZED", label: "Normalizada" },
  { value: "VERIFIED_ACTIVE", label: "Verificada activa" },
  { value: "OUTDATED", label: "Desactualizada" },
  { value: "DUPLICATE", label: "Duplicada" },
]

export function OpportunityFilters() {
  const router = useRouter()
  const searchParams = useSearchParams()

  function setParam(key: string, value: string | null) {
    const params = new URLSearchParams(searchParams.toString())
    if (value) params.set(key, value)
    else params.delete(key)
    router.push(`/opportunities?${params.toString()}`)
  }

  return (
    <div className="flex items-center gap-2">
      <Select
        value={searchParams.get("certainty") ?? ""}
        onValueChange={(value) => setParam("certainty", value || null)}
      >
        <SelectTrigger>
          <SelectValue placeholder="Certeza" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">Todas las certezas</SelectItem>
          {certaintyOptions.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={searchParams.get("lifecycle") ?? ""}
        onValueChange={(value) => setParam("lifecycle", value || null)}
      >
        <SelectTrigger>
          <SelectValue placeholder="Estado" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">Todos los estados</SelectItem>
          {lifecycleOptions.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
