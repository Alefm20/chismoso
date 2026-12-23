// Proxy server-side de la revisión de la versión de CV propuesta (DEC-010).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("not found", { status: 404 })
  const res = await fetch(`${process.env.API_URL}/assistant/proposals/${id}/version`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
    cache: "no-store",
  })
  if (!res.ok) return new Response("not found", { status: res.status })
  return Response.json(await res.json())
}
