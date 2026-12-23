// Vista previa de la importación de productos.
import { forwardUpload } from "@/lib/api/upload-proxy"
import { withSession } from "@/lib/session/with-session"

export const POST = withSession((req, _ctx, session) => forwardUpload(req, session.cookie, "/products/import/preview"))
