"use server"

import { revalidatePath } from "next/cache"
import { getApi, unwrap } from "@/lib/api/client"
import type { AutonomyPolicies, Budgets } from "@/lib/api/autonomy-types"
import { attempt } from "./result"

export async function updateSystemSettings(input: {
  autonomyPolicies?: Partial<AutonomyPolicies>
  budgets?: Partial<Budgets>
}) {
  const { error } = await attempt(async () => unwrap(await (await getApi()).PUT("/system-settings", { body: input })))
  if (error === null) revalidatePath("/settings")
  return { error }
}

export async function setKillSwitch(enabled: boolean) {
  const { error } = await attempt(async () => unwrap(await (await getApi()).POST("/system-settings/kill-switch", { body: { enabled } })))
  if (error === null) revalidatePath("/settings")
  return { error }
}
