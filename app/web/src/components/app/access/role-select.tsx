"use client"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { Role } from "@/lib/api/access-types"

/** Cambiar el rol de una persona, en la propia fila. */
export function RoleSelect({ roles, value, onChange, label, disabled }: { roles: Role[]; value: string; onChange: (roleId: string) => void; label: string; disabled?: boolean }) {
  const items = roles.map((r) => ({ value: r.id, label: r.name }))
  return (
    <Select items={items} value={value} onValueChange={(v) => v && v !== value && onChange(v)} disabled={disabled}>
      <SelectTrigger aria-label={label} className="w-full min-w-36">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
