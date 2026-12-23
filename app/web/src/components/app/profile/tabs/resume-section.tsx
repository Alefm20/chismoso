"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { motion, type Variants } from "motion/react"
import { cn } from "cn"
import {
  CodeIcon,
  DownloadIcon,
  EllipsisIcon,
  EyeIcon,
  FileTextIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Reveal } from "@/components/ui/reveal"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Dropzone } from "@/components/ui/dropzone"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { ResumeDocument } from "@/lib/api/profile-types"
import { deleteResume, uploadResume } from "@/server-actions/profile"
import { ResumeViewer } from "../resume-viewer"

// Same entrance as Reveal's "below" → "in" (not using ListingItem directly:
// it wraps children in a div, which can't sit inside a <tbody> around a <tr>).
const ROW_VARIANTS: Variants = {
  in: { y: 0, opacity: 1, filter: "blur(0px)" },
  below: { y: 6, opacity: 0, filter: "blur(6px)" },
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// Subido por la persona, o generado con el asistente (y con qué enfoque).
function resumeOrigin(r: ResumeDocument) {
  if (r.source !== "GENERATED") return "Subido"
  const approach = r.content?.plan?.approach
  return approach ? `Generado · ${approach.length > 60 ? `${approach.slice(0, 59)}…` : approach}` : "Generado"
}

function ImportResumeDialog({ disabled }: { disabled: boolean }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)

  function handleFile(file: File) {
    const formData = new FormData()
    formData.set("file", file)
    startTransition(async () => {
      const result = await uploadResume(formData)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("CV subido como nueva versión")
      setOpen(false)
      router.push("/profile/stack")
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" disabled={disabled} />}>
        <UploadIcon data-icon="inline-start" />
        Importar nuevo CV
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Importar nuevo CV</DialogTitle>
          <DialogDescription>
            Se guarda como una nueva versión; las anteriores se conservan.
          </DialogDescription>
        </DialogHeader>
        <Dropzone
          accept=".pdf,.doc,.docx"
          disabled={isPending}
          onFileSelected={handleFile}
          label={isPending ? "Subiendo…" : "Arrastra tu CV aquí"}
          hint="PDF, DOC o DOCX, o haz clic para buscarlo"
        />
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  )
}

function DeleteResumeDialog({
  resume,
  onDeleted,
}: {
  resume: ResumeDocument
  onDeleted: () => void
}) {
  const [isPending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)

  function handleDelete() {
    startTransition(async () => {
      const result = await deleteResume(resume.id)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success(`Versión v${resume.version} eliminada`)
      setOpen(false)
      onDeleted()
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <DropdownMenuItem
            variant="destructive"
            closeOnClick={false}
            onClick={(e) => {
              e.preventDefault()
              setOpen(true)
            }}
          />
        }
      >
        <Trash2Icon data-icon="inline-start" />
        Eliminar
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Eliminar versión v{resume.version}</DialogTitle>
          <DialogDescription>
            Se borra el archivo y el registro permanentemente. Esta acción no se puede deshacer.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancelar</DialogClose>
          <Button variant="destructive" disabled={isPending} onClick={handleDelete}>
            {isPending ? "Eliminando…" : "Eliminar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ResumeSection({ resumes }: { resumes: ResumeDocument[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = selectedId ? (resumes.find((r) => r.id === selectedId) ?? null) : null

  function handleDeleted(deletedId: string) {
    if (selectedId === deletedId) {
      setSelectedId(null)
    }
  }

  return (
    <div className={cn("grid gap-4", selected && "lg:grid-cols-2 lg:items-start")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">Historial de CV ({resumes.length})</h2>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/profile/stack" />}
          >
            <CodeIcon data-icon="inline-start" />
            Editar stack
          </Button>
        </div>

        <div className="max-h-[50vh] overflow-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Versión</TableHead>
                <TableHead>Origen</TableHead>
                <TableHead>Tamaño</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {resumes.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                    Todavía no se ha subido ningún CV.
                  </TableCell>
                </TableRow>
              ) : (
                resumes.map((r, i) => (
                  <motion.tr
                    key={r.id}
                    data-slot="table-row"
                    data-selected={r.id === selected?.id || undefined}
                    onClick={() => setSelectedId(r.id)}
                    initial="below"
                    animate="in"
                    variants={ROW_VARIANTS}
                    transition={{ delay: 0.04 + i * 0.05, duration: 0.4, ease: "easeOut" }}
                    className={cn(
                      "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
                      "cursor-pointer data-[selected]:bg-muted/50"
                    )}
                  >
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <FileTextIcon className="size-3.5 text-muted-foreground" />
                        <span className="font-medium">v{r.version}</span>
                        <Badge variant="outline">{r.format.toUpperCase()}</Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {resumeOrigin(r)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatBytes(r.sizeBytes)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {new Date(r.createdAt).toLocaleDateString("es-ES")}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" />}>
                          <EllipsisIcon />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setSelectedId(r.id)}>
                            <EyeIcon data-icon="inline-start" />
                            Ver
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            render={<a href={`/api/profile/resume/${r.id}/file`} />}
                          >
                            <DownloadIcon data-icon="inline-start" />
                            Descargar
                          </DropdownMenuItem>
                          <DeleteResumeDialog resume={r} onDeleted={() => handleDeleted(r.id)} />
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </motion.tr>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <div className="flex justify-end">
          <ImportResumeDialog disabled={false} />
        </div>
      </div>

      {selected && (
        <div className="h-[80vh] min-h-[640px]">
          <Reveal fill>
            <ResumeViewer resume={selected} />
          </Reveal>
        </div>
      )}
    </div>
  )
}
