import { activeHref, NAV, type NavItem } from "@/components/app/nav/nav.config"
import type { KnowledgeNodeSummary } from "@/lib/api/knowledge-types"
import type { Permission } from "@/lib/session/permission-keys"

type Screen = { href: (id: string) => string; label: string }

/** Pantalla de cada `refEntityType` (el nombre del modelo en la API). */
export const SCREENS: Record<string, Screen> = {
  TenantProduct: { href: (id) => `/products/${id}`, label: "Ver el producto" },
  Category: { href: () => "/products/categories", label: "Ver las categorías" },
  Competitor: { href: (id) => `/competitors/${id}`, label: "Ver la competencia" },
  Offer: { href: () => "/offers", label: "Ver las ofertas" },
  SourceChannel: { href: () => "/collection", label: "Ver la recogida de precios" },
  Market: { href: () => "/market", label: "Ver el estudio de mercado" },
  MarketReport: { href: () => "/market", label: "Ver el estudio de mercado" },
  AgentPlan: { href: () => "/agent?tab=planes", label: "Ver los planes" },
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Enlace a la pantalla de un dato; null si no la tiene, aún no está hecha o la persona no puede abrirla. */
export function nodeLink(
  node: Pick<KnowledgeNodeSummary, "refEntityType" | "refEntityId">,
  can: (permission: Permission) => boolean,
  nav: readonly NavItem[] = NAV,
): { href: string; label: string } | null {
  const { refEntityType: type, refEntityId: id } = node
  if (!type || !id || !UUID.test(id) || !Object.hasOwn(SCREENS, type)) return null
  const { href, label } = SCREENS[type]
  const target = href(id)
  const screen = nav.find((item) => item.href === activeHref(target.split("?")[0]))
  if (!screen?.ready || (screen.permission && !can(screen.permission))) return null
  return { href: target, label }
}
