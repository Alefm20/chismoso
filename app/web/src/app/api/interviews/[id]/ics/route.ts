import { isUuid } from "@/server-actions/validation"

// Proxy server-side de GET /interviews/:id/ics (AC4): la API exige la clave
// del servidor (DEC-010), que nunca llega al navegador. Mismo patrón que
// api/profile/resume/[id]/file/route.ts. La descarga la registra la API
// (icsDownloadedSequence).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return new Response("id no válido", { status: 400 })

  const res = await fetch(`${process.env.API_URL ?? "http://127.0.0.1:4000"}/interviews/${id}/ics`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
    cache: "no-store",
  })
  if (!res.ok) return new Response("No se pudo descargar el calendario", { status: res.status })

  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("content-type") ?? "text/calendar; charset=utf-8",
      "Content-Disposition": res.headers.get("content-disposition") ?? 'attachment; filename="entrevista.ics"',
      "Cache-Control": "no-store",
    },
  })
}
