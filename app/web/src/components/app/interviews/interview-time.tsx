import { formatInterviewTimes } from "@/lib/api/interview-types"

// Hora en la zona de la persona y, si difiere, también en la de la entrevista (AC3).
export function InterviewTime({ iso, personZone, interviewZone }: { iso: string; personZone?: string; interviewZone: string }) {
  const t = formatInterviewTimes(iso, personZone, interviewZone)
  return (
    <span>
      <time dateTime={iso}>{t.person}</time>
      {t.other && <span className="block text-xs text-muted-foreground">En la zona de la entrevista: {t.other}</span>}
    </span>
  )
}
