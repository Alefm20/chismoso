"use client"

import { useState, useTransition, type FormEvent } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import type { CompanyRelationship } from "@/lib/api/company-types"
import { createManualCompanyTarget, type ManualCompanyInput } from "@/server-actions/companies"
import { relationshipLabel } from "./query"

function optional(form: FormData, key: string) {
  const value = String(form.get(key) ?? "").trim()
  return value || undefined
}

function withProtocol(url: string | undefined) {
  if (!url) return undefined
  return /^https?:\/\//i.test(url) ? url : `https://${url}`
}

function hostnameOf(url: string | undefined) {
  if (!url) return undefined
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return undefined
  }
}

export function AddCompanyDialog() {
  const [open, setOpen] = useState(false)
  const [relationship, setRelationship] = useState<CompanyRelationship>("EMPLOYER")
  const [isPending, startTransition] = useTransition()

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const website = withProtocol(optional(form, "website"))
    const technologies = optional(form, "technologies")
      ?.split(",")
      .map((t) => t.trim())
      .filter(Boolean)
    const input: ManualCompanyInput = {
      name: String(form.get("name") ?? "").trim(),
      website,
      domain: hostnameOf(website),
      linkedinUrl: withProtocol(optional(form, "linkedinUrl")),
      industry: optional(form, "industry"),
      country: optional(form, "country"),
      city: optional(form, "city"),
      technologies: technologies?.length ? technologies : undefined,
      description: optional(form, "description"),
      relationship,
    }
    if (!input.name) {
      toast.error("El nombre es obligatorio")
      return
    }
    startTransition(async () => {
      const result = await createManualCompanyTarget(input)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Empresa añadida")
      setOpen(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>Añadir empresa</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Añadir empresa</DialogTitle>
          <DialogDescription>
            Si ya existe una empresa con el mismo dominio o nombre, se reutiliza en vez de
            duplicarla.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="company-name">Nombre *</Label>
            <Input id="company-name" name="name" required autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="company-website">Web</Label>
              <Input id="company-website" name="website" placeholder="empresa.com" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="company-linkedin">LinkedIn</Label>
              <Input id="company-linkedin" name="linkedinUrl" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="company-industry">Sector</Label>
              <Input id="company-industry" name="industry" />
            </div>
            <div className="grid gap-1.5">
              <Label>Relación</Label>
              <Select
                value={relationship}
                items={relationshipLabel}
                onValueChange={(v) => v && setRelationship(v as CompanyRelationship)}
              >
                <SelectTrigger aria-label="Relación" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(relationshipLabel).map(([v, l]) => (
                    <SelectItem key={v} value={v}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="company-country">País</Label>
              <Input id="company-country" name="country" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="company-city">Ciudad</Label>
              <Input id="company-city" name="city" />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="company-technologies">Tecnologías (separadas por comas)</Label>
            <Input id="company-technologies" name="technologies" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="company-description">Descripción</Label>
            <Textarea id="company-description" name="description" rows={3} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Guardando…" : "Añadir"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
