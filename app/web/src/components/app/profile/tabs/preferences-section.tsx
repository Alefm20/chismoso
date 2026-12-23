"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Reveal } from "@/components/ui/reveal"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { JobPreference } from "@/lib/api/profile-types"
import { updatePreferences } from "@/server-actions/profile"

function toCsv(values: string[] | undefined) {
  return (values ?? []).join(", ")
}

function fromCsv(value: string) {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
}

export function PreferencesSection({
  preferences,
  hasResume,
}: {
  preferences: JobPreference | null
  hasResume: boolean
}) {
  const [isPending, startTransition] = useTransition()
  const data = preferences?.data
  const [positions, setPositions] = useState(toCsv(data?.positions))
  const [seniority, setSeniority] = useState(data?.seniority ?? "")
  const [locations, setLocations] = useState(toCsv(data?.locations))
  const [modality, setModality] = useState(data?.modality ?? "")
  const [salaryMin, setSalaryMin] = useState(data?.salaryMin?.toString() ?? "")
  const [salaryMax, setSalaryMax] = useState(data?.salaryMax?.toString() ?? "")
  const [contractType, setContractType] = useState(data?.contractType ?? "")
  const [phone, setPhone] = useState(data?.phone ?? "")
  const [email, setEmail] = useState(data?.email ?? "")

  if (!hasResume) {
    return (
      <Reveal>
        <p className="text-sm text-muted-foreground">
          Sube un CV antes de fijar preferencias de empleo.
        </p>
      </Reveal>
    )
  }

  function submit() {
    startTransition(async () => {
      const result = await updatePreferences(
        {
          positions: fromCsv(positions),
          seniority: seniority || undefined,
          locations: fromCsv(locations),
          modality: modality ? (modality as "REMOTE" | "HYBRID" | "ONSITE") : undefined,
          salaryMin: salaryMin ? Number(salaryMin) : undefined,
          salaryMax: salaryMax ? Number(salaryMax) : undefined,
          contractType: contractType || undefined,
          phone: phone || undefined,
          email: email || undefined,
        },
        [
          "positions",
          "seniority",
          "locations",
          "modality",
          "salaryMin",
          "salaryMax",
          "contractType",
          "phone",
          "email",
        ],
      )
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Preferencias guardadas")
    })
  }

  return (
    <Reveal className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">Preferencias de empleo</h2>
      </div>

      <div className="space-y-4">
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Qué buscas</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label className="text-xs">Posiciones (en que puesto esperas trabajar)</Label>
              <Input value={positions} onChange={(e) => setPositions(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Seniority</Label>
              <Select value={seniority} onValueChange={(v) => setSeniority(v ?? "")}>
                <SelectTrigger>
                  <SelectValue placeholder="Sin preferencia" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="JUNIOR">Junior</SelectItem>
                  <SelectItem value="MID">Mid</SelectItem>
                  <SelectItem value="MID_SENIOR">Mid-senior</SelectItem>
                  <SelectItem value="SENIOR">Senior</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Modalidad</Label>
              <Select value={modality} onValueChange={(v) => setModality(v as string)}>
                <SelectTrigger>
                  <SelectValue placeholder="Sin preferencia" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="REMOTE">Remoto</SelectItem>
                  <SelectItem value="HYBRID">Híbrido</SelectItem>
                  <SelectItem value="ONSITE">Presencial</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Tipo de contrato</Label>
              <Select value={contractType} onValueChange={(v) => setContractType(v ?? "")}>
                <SelectTrigger>
                  <SelectValue placeholder="Sin preferencia" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FULL_TIME">Full time</SelectItem>
                  <SelectItem value="PART_TIME">Part time</SelectItem>
                  <SelectItem value="HOURLY">Por hora</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Expectativa salarial</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Salario mínimo</Label>
              <Input
                type="number"
                value={salaryMin}
                onChange={(e) => setSalaryMin(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Salario máximo</Label>
              <Input
                type="number"
                value={salaryMax}
                onChange={(e) => setSalaryMax(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Ubicación y contacto</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label className="text-xs">Ubicación (separadas por coma)</Label>
              <Input value={locations} onChange={(e) => setLocations(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Teléfono</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Correo</Label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-end gap-3">
        {preferences && preferences.confirmedFields.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Confirmados: {preferences.confirmedFields.join(", ")}
          </p>
        )}
        <Button onClick={submit} disabled={isPending}>
          {isPending ? "Guardando…" : "Guardar preferencias"}
        </Button>
      </div>
    </Reveal>
  )
}
