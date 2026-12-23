// Proxy server-side de GET /knowledge/export: la API exige X-Client-Key
// (DEC-010) y la clave nunca llega al navegador (patrón de
// api/profile/resume/[id]/file/route.ts).
export async function GET() {
  const res = await fetch(`${process.env.API_URL}/knowledge/export`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
    cache: "no-store",
  })

  if (!res.ok) {
    return new Response("No se pudo exportar el grafo", { status: res.status })
  }

  return new Response(res.body, {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": 'attachment; filename="graph.json"',
    },
  })
}
