"use client"

import { useSyncExternalStore } from "react"
import { useTheme } from "next-themes"
import { motion } from "motion/react"
import { flushSync } from "react-dom"
import { SunIcon, MoonIcon } from "lucide-animated"
import { cn } from "@/lib/utils"

/**
 * Runs the theme switch inside a View Transition, wiping the new theme in
 * from the top (switching to dark, below) or from the bottom (switching to
 * light, above) — matching the sun/moon pills' vertical order.
 */
function runThemeWipe(direction: "down" | "up", apply: () => void) {
  const root = document.documentElement

  if (typeof document.startViewTransition !== "function") {
    apply()
    return
  }

  const from = direction === "down" ? "inset(0% 0 100% 0)" : "inset(100% 0 0 0)"
  const to = "inset(0% 0 0% 0)"

  root.dataset.magicuiThemeVt = "active"
  root.style.setProperty("--magicui-theme-vt-clip-from", from)

  const cleanup = () => {
    delete root.dataset.magicuiThemeVt
    root.style.removeProperty("--magicui-theme-vt-clip-from")
  }

  const transition = document.startViewTransition(() => {
    flushSync(apply)
  })
  transition.finished.finally(cleanup).catch(() => {})
  transition.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [from, to] },
        {
          duration: 450,
          easing: "ease-in-out",
          fill: "forwards",
          pseudoElement: "::view-transition-new(root)",
        }
      )
    })
    .catch(() => {})
}

const subscribeNever = () => () => {}

/** Two standalone pills (sun/moon) with a sliding active indicator; picking one sweeps the whole app's theme top-to-bottom or bottom-to-top. */
export function ThemeModeSwitch() {
  // El servidor no conoce el tema: false al hidratar y true justo después.
  const mounted = useSyncExternalStore(subscribeNever, () => true, () => false)

  const { resolvedTheme, setTheme } = useTheme()
  const isDark = mounted && resolvedTheme === "dark"

  const selectTheme = (target: "light" | "dark") => {
    if (!resolvedTheme || (target === "dark") === isDark) return
    runThemeWipe(target === "dark" ? "down" : "up", () => setTheme(target))
  }

  return (
    <div className="relative z-20 flex w-fit shrink-0 flex-col items-stretch gap-0.5 self-start rounded-full bg-neutral-200 p-1.5 dark:bg-neutral-900">
      <button
        type="button"
        aria-label="Tema claro"
        onClick={() => selectTheme("light")}
        className="relative flex size-9 items-center justify-center rounded-full transition-colors"
      >
        {!isDark && (
          <motion.span
            layoutId="theme-mode-indicator"
            className="absolute inset-0 rounded-full bg-neutral-900 dark:bg-white"
            transition={{ type: "spring", stiffness: 400, damping: 32, mass: 0.8 }}
          />
        )}
        <span
          className={cn(
            "relative z-10",
            !isDark
              ? "text-primary"
              : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
          )}
        >
          <SunIcon size={20} />
        </span>
      </button>
      <button
        type="button"
        aria-label="Tema oscuro"
        onClick={() => selectTheme("dark")}
        className="relative flex size-9 items-center justify-center rounded-full transition-colors"
      >
        {isDark && (
          <motion.span
            layoutId="theme-mode-indicator"
            className="absolute inset-0 rounded-full bg-neutral-900 dark:bg-white"
            transition={{ type: "spring", stiffness: 400, damping: 32, mass: 0.8 }}
          />
        )}
        <span
          className={cn(
            "relative z-10",
            isDark
              ? "text-primary"
              : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
          )}
        >
          <MoonIcon size={20} />
        </span>
      </button>
    </div>
  )
}
