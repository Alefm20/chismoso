"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AssistantModelInfo } from "@/lib/api/assistant-types";

// Píldora del modelo dentro de la barra del cuadro de escritura.
export function ModelPicker({ models, value, disabled, onChange }: {
  models: AssistantModelInfo[];
  value: string;
  disabled?: boolean;
  onChange: (id: string) => void;
}) {
  if (models.length === 0) return null;
  const current = models.find((m) => m.id === value);
  return (
    <Select value={value} onValueChange={(v) => onChange(v as string)} disabled={disabled}>
      <SelectTrigger
        size="sm"
        aria-label="Modelo"
        title="Modelo"
        className="h-8 w-auto max-w-44 rounded-full border-transparent bg-transparent px-3 text-xs text-muted-foreground shadow-none hover:bg-muted dark:bg-transparent dark:hover:bg-muted"
      >
        <SelectValue>{current?.label ?? "Modelo"}</SelectValue>
      </SelectTrigger>
      {/* El botón es estrecho: la lista toma el ancho de su texto y se abre arriba. */}
      <SelectContent side="top" align="start" alignItemWithTrigger={false} className="w-max max-w-(--available-width)">
        {models.map((m) => (
          <SelectItem key={m.id} value={m.id}>
            {m.label} · {m.hint}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
