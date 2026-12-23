"use client"

import Image from "next/image"

import { UserMenu } from "@/components/app/access/user-menu"
import { useHeaderSlots } from "./header-provider"
import { HelpMenu } from "./help-menu"
import { NotificationsBell } from "./notifications-bell"

export function DashboardHeader() {
  const { setTabsNode, setActionNode } = useHeaderSlots()

  return (
    <header className="sticky top-0 z-30 flex h-14 w-full shrink-0 items-center gap-4 bg-background/80 px-6 backdrop-blur">
      <div className="flex shrink-0 items-center gap-2">
        <Image
          src="/brand/fw-logo.png"
          width={28}
          height={28}
          alt=""
          priority
          className="size-7 shrink-0"
        />
        <span className="text-sm font-semibold whitespace-pre">FindWork</span>
      </div>

      <div className="flex flex-1 items-center justify-center" ref={setTabsNode} />

      <div className="flex shrink-0 items-center gap-2">
        <HelpMenu />
        <NotificationsBell />
        <div ref={setActionNode} />
        <UserMenu />
      </div>
    </header>
  )
}
