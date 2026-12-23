"use client"

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { motion } from "motion/react"
import { RevealGroup } from "@/components/ui/reveal"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className
      )}
      {...props}
    />
  )
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-10 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        // En pantallas estrechas se desliza: si no, las últimas pestañas quedan fuera.
        default: "max-w-full justify-start overflow-x-auto bg-muted [scrollbar-width:none]",
        line: "gap-1 bg-transparent",
        pill: "rounded-full bg-secondary p-1",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  )
}

function TabsTrigger({
  className,
  children,
  ...props
}: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-base font-medium whitespace-nowrap text-foreground/60 transition-colors group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "data-active:text-foreground dark:data-active:text-foreground",
        "group-data-[variant=pill]/tabs-list:rounded-full group-data-[variant=pill]/tabs-list:text-muted-foreground group-data-[variant=pill]/tabs-list:not-data-active:hover:text-foreground group-data-[variant=pill]/tabs-list:data-active:text-brand group-data-[variant=pill]/tabs-list:dark:data-active:text-primary-foreground",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
        className
      )}
      {...props}
      render={(triggerProps, state) => (
        <button {...triggerProps}>
          {state.active && (
            <motion.span
              layoutId="tabs-active-indicator"
              className="absolute inset-0 rounded-md bg-background shadow-sm group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:shadow-none group-data-[variant=pill]/tabs-list:rounded-full group-data-[variant=pill]/tabs-list:bg-foreground group-data-[variant=pill]/tabs-list:shadow-none dark:border dark:border-input dark:bg-input/30 group-data-[variant=pill]/tabs-list:dark:border-0 group-data-[variant=pill]/tabs-list:dark:bg-primary"
              transition={{ type: "spring", stiffness: 400, damping: 32, mass: 0.8 }}
            />
          )}
          <span className="relative z-10 inline-flex items-center gap-1.5">
            {children}
          </span>
        </button>
      )}
    />
  )
}

interface TabsContentProps extends TabsPrimitive.Panel.Props {
  /**
   * Staggered entrance of the panel's direct children each time the tab is
   * shown (Base UI unmounts hidden panels, so every switch is a new mount).
   * Turn off where the content already animates itself. @default true
   */
  reveal?: boolean
}

function TabsContent({ className, children, reveal = true, ...props }: TabsContentProps) {
  // A state-function className can only live on the panel itself.
  if (!reveal || typeof className === "function") {
    return (
      <TabsPrimitive.Panel
        data-slot="tabs-content"
        className={cn("flex-1 text-sm outline-none", className)}
        {...props}
      >
        {children}
      </TabsPrimitive.Panel>
    )
  }

  // className goes to the group so spacing (space-y-*) applies between the
  // reveal wrappers, which are the panel content's real children.
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className="flex-1 text-sm outline-none"
      {...props}
    >
      <RevealGroup className={className}>{children as React.ReactNode}</RevealGroup>
    </TabsPrimitive.Panel>
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
