"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { ChevronsUpDownIcon, PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Reveal } from "@/components/ui/reveal"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { FactKind, FactOrigin } from "@/lib/api/profile-types"
import { createFact } from "@/server-actions/profile"

const KINDS: FactKind[] = [
  "EXPERIENCE",
  "SKILL",
  "TECHNOLOGY",
  "PROJECT",
  "ACHIEVEMENT",
  "EDUCATION",
  "LANGUAGE",
  "LINK",
]

export function CreateFactDialog({ disabled }: { disabled: boolean }) {
  const [isPending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<FactKind>("SKILL")
  const [kindOpen, setKindOpen] = useState(false)
  const [content, setContent] = useState("")

  function submit() {
    if (!content.trim()) return
    startTransition(async () => {
      const result = await createFact({ kind, content, origin: "CORRECTED_USER" satisfies FactOrigin })
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Hecho añadido")
      setContent("")
      setKind("SKILL")
      setOpen(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" disabled={disabled} />}>
        <PlusIcon data-icon="inline-start" />
        Nuevo hecho
      </DialogTrigger>
      <DialogContent>
        <Reveal className="space-y-4">
          <DialogHeader>
            <DialogTitle>Nuevo hecho</DialogTitle>
            <DialogDescription>
              Queda pendiente de revisión hasta que lo confirmes.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs">Tipo</Label>
            <Popover open={kindOpen} onOpenChange={setKindOpen}>
              <PopoverTrigger
                render={
                  <Button variant="outline" className="w-full justify-between font-normal" />
                }
              >
                <span>{kind}</span>
                <ChevronsUpDownIcon className="size-4 text-muted-foreground" />
              </PopoverTrigger>
              <PopoverContent className="w-(--anchor-width) p-0">
                <Command>
                  <CommandInput placeholder="Buscar tipo…" />
                  <CommandList>
                    <CommandEmpty>Sin resultados.</CommandEmpty>
                    <CommandGroup>
                      {KINDS.map((k) => (
                        <CommandItem
                          key={k}
                          value={k}
                          onSelect={() => {
                            setKind(k)
                            setKindOpen(false)
                          }}
                        >
                          {k}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs">Contenido</Label>
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Describe el hecho"
              rows={4}
            />
          </div>

          <Button onClick={submit} disabled={isPending || !content.trim()}>
            <PlusIcon data-icon="inline-start" />
            {isPending ? "Añadiendo…" : "Añadir hecho"}
          </Button>
        </Reveal>
      </DialogContent>
    </Dialog>
  )
}
