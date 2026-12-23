"use client"

import { useTheme } from "next-themes"

import { AnimatedThemeToggler } from "@/components/app/animated-theme-toggler"
import { cn } from "@/lib/utils"

function ThemeToggle({
  className,
  children,
}: {
  className?: string
  children?: React.ReactNode
}) {
  const { resolvedTheme, setTheme } = useTheme()

  return (
    <AnimatedThemeToggler
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      onThemeChange={setTheme}
      className={cn(
        "inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background text-foreground hover:bg-muted",
        className
      )}
    >
      {children}
    </AnimatedThemeToggler>
  )
}

export { ThemeToggle }
