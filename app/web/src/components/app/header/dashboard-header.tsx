"use client"

import { UserMenu } from "@/components/app/access/user-menu"
import { BrandName } from "@/components/app/brand-name"
import { Can } from "@/components/ds/permissions/permissions"
import { useHeaderSlots } from "./header-provider"
import { HelpMenu } from "./help-menu"
import { NotificationsBell } from "./notifications-bell"

export function DashboardHeader() {
  const { setTabsNode, setActionNode } = useHeaderSlots()

  return (
    <header className="sticky top-0 z-30 flex h-14 w-full shrink-0 items-center gap-4 bg-background/80 px-6 backdrop-blur">
      <BrandName className="shrink-0 text-base" />

      <div className="flex flex-1 items-center justify-center" ref={setTabsNode} />

      <div className="flex shrink-0 items-center gap-2">
        <HelpMenu />
        <Can permission="avisos.ver">
          <NotificationsBell />
        </Can>
        <div ref={setActionNode} />
        <UserMenu />
      </div>
    </header>
  )
}
