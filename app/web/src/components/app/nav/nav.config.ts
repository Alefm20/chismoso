import type { ComponentType } from "react"
import {
  BellIcon,
  BotIcon,
  BoxesIcon,
  ChartLineIcon,
  CircleDollarSignIcon,
  CloudDownloadIcon,
  GitCompareIcon,
  HistoryIcon,
  LayoutGridIcon,
  PlugZapIcon,
  ReceiptTextIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TelescopeIcon,
  UsersIcon,
} from "lucide-animated"
import type { Permission } from "@/lib/session/permission-keys"

// Mapa único de pantallas: de aquí salen la barra lateral y la ayuda por ruta.
// nav.config.test.ts comprueba que cada página tiene su entrada, su ayuda y su asistente.

/** Clave del asistente de la pantalla (SCOPE_KEYS en app/api). */
export type ScreenScope =
  | "all"
  | "summary"
  | "notifications"
  | "study"
  | "competitors"
  | "offers"
  | "matching"
  | "products"
  | "collection"
  | "rates"
  | "agent"
  | "settings"
  | "store"
  | "users"
  | "audit"

export const NAV_GROUPS = ["Inicio", "Mercado", "Nuestra tienda", "Datos", "IA", "Ajustes"] as const
export type NavGroup = (typeof NAV_GROUPS)[number]

export interface NavItem {
  scope: ScreenScope
  group: NavGroup
  label: string
  href: string
  icon: ComponentType<{ size?: number }>
  /** Permiso `recurso.accion` para verla; null si la ve cualquiera. El mismo que el PageGuard de su página. */
  permission: Permission | null
  /** false: la página todavía es un aviso de «en preparación». */
  ready: boolean
}

/** Entrada de la pantalla abierta: la ruta más larga que la contiene (`/products/123` → `/products`). `/` solo coincide exacta. */
export function activeHref(pathname: string | null): string | null {
  let best: string | null = null
  for (const { href } of NAV) {
    const hit = pathname === href || (href !== "/" && pathname?.startsWith(`${href}/`))
    if (hit && (!best || href.length > best.length)) best = href
  }
  return best
}

export const NAV: readonly NavItem[] = [
  { scope: "summary", group: "Inicio", label: "Resumen", href: "/", icon: LayoutGridIcon, permission: null, ready: true },
  { scope: "notifications", group: "Inicio", label: "Notificaciones", href: "/notifications", icon: BellIcon, permission: "avisos.ver", ready: true },

  { scope: "study", group: "Mercado", label: "Estudio de mercado", href: "/market", icon: ChartLineIcon, permission: "estudio.ver", ready: false },
  { scope: "competitors", group: "Mercado", label: "Competencias", href: "/competitors", icon: TelescopeIcon, permission: "competidores.ver", ready: true },
  { scope: "offers", group: "Mercado", label: "Ofertas", href: "/offers", icon: ReceiptTextIcon, permission: "ofertas.ver", ready: true },
  { scope: "matching", group: "Mercado", label: "Emparejar", href: "/matching", icon: GitCompareIcon, permission: "ofertas.editar", ready: true },

  { scope: "products", group: "Nuestra tienda", label: "Productos", href: "/products", icon: BoxesIcon, permission: "catalogo.ver", ready: true },
  { scope: "store", group: "Nuestra tienda", label: "Conexión TioDomin", href: "/settings/tiodomin", icon: PlugZapIcon, permission: "tienda.ver", ready: false },

  { scope: "collection", group: "Datos", label: "Recogida de precios", href: "/collection", icon: CloudDownloadIcon, permission: "canales.ver", ready: true },
  { scope: "rates", group: "Datos", label: "Tasas", href: "/rates", icon: CircleDollarSignIcon, permission: "tasas.ver", ready: true },

  { scope: "all", group: "IA", label: "Asistente", href: "/assistant", icon: SparklesIcon, permission: "ia.usar", ready: true },
  { scope: "agent", group: "IA", label: "Centro del agente", href: "/agent", icon: BotIcon, permission: "ia.usar", ready: true },

  { scope: "settings", group: "Ajustes", label: "Configuración", href: "/settings", icon: SettingsIcon, permission: "ia.configurar", ready: true },
  { scope: "users", group: "Ajustes", label: "Usuarios", href: "/settings/users", icon: UsersIcon, permission: "usuarios.ver", ready: true },
  { scope: "users", group: "Ajustes", label: "Roles", href: "/settings/roles", icon: ShieldCheckIcon, permission: "roles.ver", ready: true },
  { scope: "audit", group: "Ajustes", label: "Auditoría", href: "/audit", icon: HistoryIcon, permission: "auditoria.ver", ready: true },
]

/** Si quien tiene estos permisos puede abrir la pantalla a la que lleva `href`. Una que no está en el menú no se le ofrece. */
export function canOpen(href: string, can: (permission: Permission) => boolean): boolean {
  const path = activeHref(href.split(/[?#]/)[0])
  const screen = NAV.find((n) => n.href === path)
  return screen !== undefined && (screen.permission === null || can(screen.permission))
}
