"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { motion, type Variants } from "motion/react"
import { PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Reveal } from "@/components/ui/reveal"
import type { TechCategory, Technology } from "@/lib/api/profile-types"
import { addTechnology, saveSkills } from "@/server-actions/profile"

const CATEGORY_LABEL: Record<TechCategory, string> = {
  FRONTEND: "Frontend",
  BACKEND: "Backend",
  DATABASE: "Bases de datos",
  DEVOPS: "DevOps",
  CLOUD: "Cloud",
  MOBILE: "Mobile",
  TESTING: "Testing",
  OTHER: "Otros",
}

const CATEGORY_ORDER: TechCategory[] = [
  "FRONTEND",
  "BACKEND",
  "DATABASE",
  "DEVOPS",
  "CLOUD",
  "MOBILE",
  "TESTING",
  "OTHER",
]

// Same "pop" entrance as AnimatedList (components/ui/animated-list.tsx):
// scale + translateY stagger, reused here directly on each chip instead of
// the listbox component itself (chips are multi-select, AnimatedList is a
// single-selection listbox — its entrance animation is what we borrow).
const CHIP_VARIANTS: Variants = {
  in: { y: 0, opacity: 1, scale: 1 },
  below: { y: 12, opacity: 0, scale: 0.8 },
}

function TechnologyChip({
  technology,
  selected,
  suggested,
  index,
  onToggle,
}: {
  technology: Technology
  selected: boolean
  suggested: boolean
  index: number
  onToggle: () => void
}) {
  return (
    <motion.div
      initial="below"
      animate="in"
      variants={CHIP_VARIANTS}
      transition={{ delay: 0.04 + index * 0.05, duration: 0.35, ease: "easeOut" }}
    >
      <Button
        type="button"
        size="sm"
        variant={selected ? "default" : "outline"}
        onClick={onToggle}
        aria-pressed={selected}
        className="gap-1.5"
      >
        {technology.name}
        {suggested && (
          <Badge variant={selected ? "secondary" : "outline"} className="h-4 px-1 text-[10px]">
            CV
          </Badge>
        )}
      </Button>
    </motion.div>
  )
}

function AddTechnologyChip({
  category,
  onAdded,
}: {
  category: TechCategory
  onAdded: (technology: Technology) => void
}) {
  const [isPending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")

  function submit() {
    if (!name.trim()) return
    startTransition(async () => {
      const result = await addTechnology(category, name.trim())
      if (result.error || !result.technology) {
        toast.error(result.error ?? "Error inesperado")
        return
      }
      onAdded(result.technology)
      toast.success(`"${result.technology.name}" añadida al catálogo`)
      setName("")
      setOpen(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" size="sm" variant="outline" className="gap-1.5" />}>
        <PlusIcon data-icon="inline-start" />
        Agregar
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Añadir tecnología a {CATEGORY_LABEL[category]}</DialogTitle>
          <DialogDescription>
            Se añade al catálogo y queda seleccionada para tu stack.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">Nombre</Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="p. ej. SvelteKit"
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancelar</DialogClose>
          <Button disabled={isPending || !name.trim()} onClick={submit}>
            {isPending ? "Añadiendo…" : "Añadir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function TechnologyStackForm({
  technologies: initialTechnologies,
  selectedIds,
  suggestedIds,
}: {
  technologies: Technology[]
  selectedIds: string[]
  suggestedIds: string[]
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [technologies, setTechnologies] = useState(initialTechnologies)
  const [selected, setSelected] = useState(() => new Set([...selectedIds, ...suggestedIds]))
  const suggestedSet = new Set(suggestedIds)

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function save() {
    startTransition(async () => {
      const result = await saveSkills([...selected])
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Stack guardado")
      router.back()
    })
  }

  return (
    <div className="space-y-6">
      <Reveal className="space-y-4">
        {CATEGORY_ORDER.map((category) => (
          <Card key={category}>
            <CardHeader>
              <CardTitle className="text-sm">{CATEGORY_LABEL[category]}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {technologies
                .filter((t) => t.category === category)
                .map((t, i) => (
                  <TechnologyChip
                    key={t.id}
                    technology={t}
                    selected={selected.has(t.id)}
                    suggested={suggestedSet.has(t.id)}
                    index={i}
                    onToggle={() => toggle(t.id)}
                  />
                ))}
              <AddTechnologyChip
                category={category}
                onAdded={(technology) => {
                  setTechnologies((prev) => [...prev, technology])
                  setSelected((prev) => new Set(prev).add(technology.id))
                }}
              />
            </CardContent>
          </Card>
        ))}
      </Reveal>

      <div className="flex justify-end">
        <Button onClick={save} disabled={isPending}>
          {isPending ? "Guardando…" : "Guardar stack"}
        </Button>
      </div>
    </div>
  )
}
