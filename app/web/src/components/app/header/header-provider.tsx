"use client"

import React, { createContext, useContext, useState } from "react"

interface HeaderSlotContextValue {
  tabsNode: HTMLDivElement | null
  actionNode: HTMLDivElement | null
  setTabsNode: (node: HTMLDivElement | null) => void
  setActionNode: (node: HTMLDivElement | null) => void
}

const HeaderSlotContext = createContext<HeaderSlotContextValue | undefined>(undefined)

export function HeaderProvider({ children }: { children: React.ReactNode }) {
  const [tabsNode, setTabsNode] = useState<HTMLDivElement | null>(null)
  const [actionNode, setActionNode] = useState<HTMLDivElement | null>(null)

  return (
    <HeaderSlotContext.Provider value={{ tabsNode, actionNode, setTabsNode, setActionNode }}>
      {children}
    </HeaderSlotContext.Provider>
  )
}

export function useHeaderSlots() {
  const context = useContext(HeaderSlotContext)
  if (!context) {
    throw new Error("useHeaderSlots must be used within a HeaderProvider")
  }
  return context
}
