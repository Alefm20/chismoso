import { cache } from "react"
import { getApi, unwrap } from "@/lib/api/client"
import type { Me } from "./session-provider"

/**
 * La persona de esta petición, con sus permisos (GET /me). Sin sesión lleva a /login.
 * `cache` de React solo dura lo que dura la petición: no se comparte entre personas.
 */
export const getMe = cache(async (): Promise<Me> => unwrap(await (await getApi()).GET("/me")))
