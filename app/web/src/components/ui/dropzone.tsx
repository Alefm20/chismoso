"use client"

import * as React from "react"
import { cn } from "cn"
import { UploadIcon } from "lucide-react"

export interface DropzoneProps extends Omit<React.ComponentProps<"div">, "onDrop"> {
  accept?: string
  disabled?: boolean
  onFileSelected: (file: File) => void
  label?: string
  hint?: string
}

function Dropzone({
  accept,
  disabled,
  onFileSelected,
  label = "Arrastra un archivo aquí",
  hint = "o haz clic para buscarlo",
  className,
  ...props
}: DropzoneProps) {
  const [isDragging, setIsDragging] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  function handleFiles(files: FileList | null) {
    const file = files?.[0]
    if (file) onFileSelected(file)
  }

  return (
    <div
      data-slot="dropzone"
      data-dragging={isDragging || undefined}
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled) setIsDragging(true)
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setIsDragging(false)
        if (!disabled) handleFiles(e.dataTransfer.files)
      }}
      onClick={() => !disabled && inputRef.current?.click()}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onKeyDown={(e) => {
        if (!disabled && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault()
          inputRef.current?.click()
        }
      }}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-input px-6 py-10 text-center transition-colors outline-none",
        "hover:border-ring/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        "data-[dragging]:border-ring data-[dragging]:bg-muted/50",
        disabled && "pointer-events-none opacity-50",
        className
      )}
      {...props}
    >
      <UploadIcon className="size-6 text-muted-foreground" />
      <div className="space-y-0.5">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(e) => {
          handleFiles(e.target.files)
          // Sin esto, volver a elegir el mismo archivo ya corregido no avisa.
          e.target.value = ""
        }}
        className="sr-only"
      />
    </div>
  )
}

export { Dropzone }
