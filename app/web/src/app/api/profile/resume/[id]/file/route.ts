// Proxy server-side: la API solo escucha en 127.0.0.1 y exige X-Client-Key
// (DEC-010), así que el navegador nunca puede pedirle el archivo directo.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const disposition = new URL(req.url).searchParams.get("disposition")
  const query = disposition === "inline" ? "?disposition=inline" : ""
  const res = await fetch(`${process.env.API_URL}/profile/resume/${id}/file${query}`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
  })

  if (!res.ok) {
    return new Response("not found", { status: res.status })
  }

  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": res.headers.get("content-disposition") ?? "attachment",
    },
  })
}
