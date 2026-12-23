// Proxy server-side del PDF propuesto: la API solo escucha en 127.0.0.1 y
// exige X-Client-Key (DEC-010), así que el navegador no puede pedirlo directo.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("not found", { status: 404 })
  const res = await fetch(`${process.env.API_URL}/assistant/proposals/${id}/preview`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
    cache: "no-store",
  })
  if (!res.ok) return new Response("not found", { status: res.status })
  return new Response(res.body, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline" },
  })
}
