import { isUuid } from "@/server-actions/validation"

// Proxy server-side de GET /applications/:id/artifacts/:artifactId/file: la API exige la clave
// del servidor (DEC-010), que nunca llega al navegador. Mismo patrón que
// api/interviews/[id]/ics/route.ts. La API verifica el sha256 antes de servir los bytes.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; artifactId: string }> }) {
  const { id, artifactId } = await params
  if (!isUuid(id) || !isUuid(artifactId)) return new Response("id no válido", { status: 400 })

  const res = await fetch(`${process.env.API_URL ?? "http://127.0.0.1:4000"}/applications/${id}/artifacts/${artifactId}/file`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
    cache: "no-store",
  })
  if (!res.ok) return new Response("No se pudo descargar el documento", { status: res.status })

  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": res.headers.get("content-disposition") ?? 'attachment; filename="documento"',
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  })
}
