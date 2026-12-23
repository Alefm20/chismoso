"use client"

import { createPortal } from "react-dom"
import { useHeaderSlots } from "./header-provider"

/** Portals its children into the header's center slot (page-specific tabs). */
export function HeaderTabs({ children }: { children: React.ReactNode }) {
  const { tabsNode } = useHeaderSlots()
  if (!tabsNode) return null
  return createPortal(children, tabsNode)
}

/** Portals its children into the header's right slot, where the avatar sits in the reference design — replaced here by the page's primary action. */
export function HeaderAction({ children }: { children: React.ReactNode }) {
  const { actionNode } = useHeaderSlots()
  if (!actionNode) return null
  return createPortal(children, actionNode)
}
