import { Reveal } from "@/components/ui/reveal"

/**
 * Next remounts a template on every navigation (unlike the layout), so this
 * Reveal replays the entrance on each dashboard screen — including revisits.
 * Pages add their own block-by-block stagger with <RevealGroup>.
 */
export default function DashboardTemplate({ children }: { children: React.ReactNode }) {
  return (
    <Reveal className="flex flex-1 flex-col" duration={0.3}>
      {children}
    </Reveal>
  )
}
