"use client"
import { useState } from "react"
import { LogOutIcon, UserIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { logoutAction } from "@/lib/actions/auth"
import { writeStoredSessionId } from "@/lib/api/assistant-types"
import { useSession } from "@/lib/session/session-provider"

/** Quién ha entrado, con qué rol, y salir. Aquí irá «Cambiar mi contraseña» cuando exista POST /me/password. */
export function UserMenu() {
  const { me } = useSession()
  const [leaving, setLeaving] = useState(false)
  const name = me.user.name ?? me.user.email

  async function leave() {
    setLeaving(true)
    try {
      const to = await logoutAction()
      // La conversación recordada en este navegador es de quien sale.
      writeStoredSessionId(window.localStorage, null)
      // Carga completa: no queda en memoria nada de esta persona.
      window.location.replace(to)
    } catch {
      setLeaving(false)
      toast.error("No se pudo salir. Prueba otra vez.")
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon" aria-label={`Tu cuenta: ${name}`}>
            <UserIcon aria-hidden className="size-5" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <span className="block truncate text-sm font-medium text-foreground">{name}</span>
            {me.user.name && <span className="block truncate text-xs">{me.user.email}</span>}
            {me.role && <span className="block text-xs">Rol: {me.role.name}</span>}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem closeOnClick={false} disabled={leaving} onClick={() => void leave()}>
          <LogOutIcon aria-hidden />
          {leaving ? "Saliendo…" : "Salir"}
        </DropdownMenuItem>
        <p className="px-2 pb-1 text-xs text-muted-foreground">Sales de todos tus equipos.</p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
