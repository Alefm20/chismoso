"use client"

import * as React from "react"
import { motion, useReducedMotion, type Variants } from "motion/react"
import { cn } from "cn"

/** Elements a Reveal can render as. `tr`/`li` keep tables and lists valid
 * HTML (a `div` can't sit inside `tbody`/`ul` — see DEC-037). */
export type RevealElement = "div" | "section" | "header" | "li" | "tr"

const MOTION_TAGS = {
  div: motion.div,
  section: motion.section,
  header: motion.header,
  li: motion.li,
  tr: motion.tr,
} as const

interface RevealProps {
  children: React.ReactNode
  className?: string
  duration?: number
  delay?: number
  /** Element to render. @default "div" */
  as?: RevealElement
  /** For grid cells: stretches the wrapper (and its single child) to fill the
   * cell, so the wrapper doesn't break the grid's row-stretch sizing. */
  fill?: boolean
  /**
   * Reacts to scroll: hides again (from above or below, matching scroll
   * direction) when the element leaves the viewport, instead of staying
   * visible forever after the first mount animation.
   * @default false
   */
  scroll?: boolean
}

type RevealState = "in" | "above" | "below"

interface RevealPhase {
  state: RevealState
  /** The transition delay to use for *this* state change only. */
  delay: number
}

const variants: Variants = {
  in: { y: 0, opacity: 1, filter: "blur(0px)" },
  above: { y: -6, opacity: 0, filter: "blur(6px)" },
  below: { y: 6, opacity: 0, filter: "blur(6px)" },
}

/** prefers-reduced-motion: no movement or blur, only a plain fade. */
const reducedVariants: Variants = {
  in: { opacity: 1 },
  above: { opacity: 0 },
  below: { opacity: 0 },
}

/** Entrance (and, with `scroll`, exit) animation — adapted from MagicUI's
 * BlurFade. Without `scroll`, trimmed of the scroll-triggered `useInView`
 * logic since content is already in viewport on mount. */
export function Reveal({
  children,
  className,
  duration = 0.4,
  delay = 0,
  as = "div",
  fill = false,
  scroll = false,
}: RevealProps) {
  const reduced = useReducedMotion() ?? false
  const ref = React.useRef<HTMLElement>(null)
  // Read only inside the observer callback (an event, not render), so the
  // very first "in" transition can still read its pre-entrance value.
  const enteredBeforeRef = React.useRef(false)
  const [phase, setPhase] = React.useState<RevealPhase>(() => ({
    state: scroll ? "below" : "in",
    delay: 0.04 + delay,
  }))

  React.useEffect(() => {
    if (!scroll) return
    const el = ref.current
    if (!el) return

    // Reduced motion: no scroll hide/show; the render shows it as "in".
    if (reduced) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          const wasEnteredBefore = enteredBeforeRef.current
          enteredBeforeRef.current = true
          setPhase({ state: "in", delay: wasEnteredBefore ? 0 : 0.04 + delay })
          return
        }
        const center = window.innerHeight / 2
        const elementCenter = entry.boundingClientRect.top + entry.boundingClientRect.height / 2
        setPhase({ state: elementCenter < center ? "above" : "below", delay: 0 })
      },
      { threshold: 0.5 }
    )
    observer.observe(el)

    return () => observer.disconnect()
  }, [scroll, delay, reduced])

  const Tag = MOTION_TAGS[as] as typeof motion.div

  return (
    <Tag
      ref={ref as React.Ref<HTMLDivElement>}
      initial="below"
      animate={reduced ? "in" : phase.state}
      variants={reduced ? reducedVariants : variants}
      transition={{ delay: phase.delay, duration: reduced ? 0.2 : duration, ease: "easeOut" }}
      className={cn(fill && "flex h-full [&>*]:w-full [&>*]:flex-1", className)}
    >
      {children}
    </Tag>
  )
}

interface RevealGroupProps {
  children: React.ReactNode
  className?: string
  /** Container element. @default "div" */
  as?: "div" | "section" | "ul" | "tbody"
  /** Seconds between consecutive children. @default 0.06 */
  stagger?: number
  /** Delay before the first child. @default 0 */
  delay?: number
  /** Element each non-Reveal child is wrapped in (`li` inside `ul`, `tr`
   * inside `tbody`). @default "div" */
  itemAs?: RevealElement
  /** Passed to the wrappers it creates (grid cells). */
  fill?: boolean
}

/**
 * Staggered entrance for a block of content: each *direct* child reveals
 * one after another. Children that already are a `<Reveal>` get their delay
 * assigned (unless they set one); anything else is wrapped in a `<Reveal>`.
 * Nested Reveals deeper in the tree keep their own timing.
 */
export function RevealGroup({
  children,
  className,
  as = "div",
  stagger = 0.06,
  delay = 0,
  itemAs = "div",
  fill = false,
}: RevealGroupProps) {
  const Container = as
  let index = 0

  const items = React.Children.map(children, (child) => {
    if (child === null || child === undefined || typeof child === "boolean") return child
    const childDelay = delay + index++ * stagger

    if (React.isValidElement<RevealProps>(child) && child.type === Reveal) {
      return child.props.delay === undefined
        ? React.cloneElement(child, { delay: childDelay })
        : child
    }

    const key = React.isValidElement(child) ? child.key ?? undefined : undefined
    return (
      <Reveal key={key} as={itemAs} delay={childDelay} fill={fill}>
        {child}
      </Reveal>
    )
  })

  return <Container className={className}>{items}</Container>
}
