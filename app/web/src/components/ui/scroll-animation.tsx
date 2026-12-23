"use client"

import * as React from "react"
import { cn } from "cn"

type ScrollAnimationVariant = "pop" | "slide" | "fade"
type ScrollAnimationState = "in" | "above" | "below"

interface ScrollAnimationProps extends React.ComponentProps<"div"> {
  /** Entrance/exit animation style. @default "pop" */
  animation?: ScrollAnimationVariant
  /** IntersectionObserver threshold (0-1). @default 0.5 */
  threshold?: number
  /** IntersectionObserver rootMargin. */
  rootMargin?: string
  /** Once visible, never hide again on scroll-out. @default false */
  once?: boolean
}

const HIDDEN: Record<ScrollAnimationVariant, Record<"above" | "below", string>> = {
  pop: { above: "translate3d(0, -12px, 0) scale(0.8)", below: "translate3d(0, 12px, 0) scale(0.8)" },
  slide: { above: "translate3d(0, -28px, 0) scale(0.98)", below: "translate3d(0, 28px, 0) scale(0.98)" },
  fade: { above: "translate3d(0, -4px, 0)", below: "translate3d(0, 4px, 0)" },
}

// Same spring feel as AnimatedList (animated-list.tsx): a `linear()` easing
// approximation of a spring curve for the transform, with Safari <16.4
// falling back to a bouncy cubic-bezier.
const SPRING =
  "linear(0, 0.0603, 0.2033, 0.3821, 0.5633, 0.7258, 0.8584, 0.9574, 1.0242, 1.0634, 1.0809, 1.0828, 1.0747, 1.0613, 1.046, 1.0313, 1.0186, 1.0085, 1.0012, 0.9965, 0.994, 0.9931, 0.9933, 0.9941, 0.9953, 0.9966, 0.9978, 0.9988, 1)"

function springTransition() {
  const springEase =
    typeof CSS !== "undefined" && CSS.supports?.("transition-timing-function", "linear(0, 1)")
      ? SPRING
      : "cubic-bezier(0.34, 1.4, 0.64, 1)"
  return `transform 620ms ${springEase}, opacity 300ms cubic-bezier(0.22, 1, 0.36, 1)`
}

/**
 * ScrollAnimation — reveals its children when they enter the viewport and
 * hides them (from above or below, matching scroll direction) when they
 * leave, symmetric in both scroll directions. Mirrors AnimatedList's reveal
 * mechanics and spring transition, driven by IntersectionObserver instead
 * of per-scroll position math.
 */
function ScrollAnimation({
  animation = "pop",
  threshold = 0.5,
  rootMargin,
  once = false,
  className,
  style,
  children,
  ...props
}: ScrollAnimationProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [state, setState] = React.useState<ScrollAnimationState>(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "in" : "below"
  )
  const seenRef = React.useRef(false)

  React.useEffect(() => {
    const el = ref.current
    if (!el) return

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (reduced) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          seenRef.current = true
          setState("in")
          return
        }
        if (once && seenRef.current) return
        const center = window.innerHeight / 2
        const elementCenter = entry.boundingClientRect.top + entry.boundingClientRect.height / 2
        setState(elementCenter < center ? "above" : "below")
      },
      { threshold, rootMargin }
    )
    observer.observe(el)

    return () => observer.disconnect()
  }, [threshold, rootMargin, once])

  const pose = state === "in" ? "" : HIDDEN[animation][state]

  return (
    <div
      ref={ref}
      data-slot="scroll-animation"
      data-state={state}
      className={cn("motion-reduce:transition-none", className)}
      style={{ transform: pose, opacity: pose ? 0 : 1, transition: springTransition(), ...style }}
      {...props}
    >
      {children}
    </div>
  )
}

export { ScrollAnimation }
