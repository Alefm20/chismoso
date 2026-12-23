# Qué hacer con cada error

## Se para y se dice
| Código | Qué significa |
|---|---|
| `BLOCKED` | El sitio bloquea: 401, 403, 429, captcha o página de comprobación |
| `ROBOTS` | robots.txt no permite esa ruta |
| `OFF_SITE` | Un enlace lleva a otro sitio. Si pasa en todos, la receta es del sitio equivocado |
| `UNAVAILABLE` | El lector con navegador no está. No es un fallo de la tienda |

Con `BLOCKED` o `ROBOTS` no hay corrección posible: no se prueba otro método, otra dirección ni otra hora.

## Se corrige la receta
| Código o síntoma | Causa habitual | Qué mirar |
|---|---|---|
| `NO_ITEMS` | El contenedor no coincide o la página llega vacía | `item.path`; si llega vacía, otro método |
| `MIN_ITEMS` | Menos productos de los esperados | ¿Faltan páginas o categorías? No bajes `minItems` solo para que pase |
| `NO_ID` | Producto sin SKU ni enlace propio | `item.link` |
| `BAD_SKU` | Coge más de un valor o un texto largo | El selector del SKU, o quitarlo |
| `ID_CONFLICT` | Dos productos distintos con el mismo SKU | El SKU no es único: usa el enlace |
| `URL_MISMATCH` | Los datos son de un producto relacionado | Lee la ficha, no el bloque de relacionados |
| `REDIRECT` | La ficha lleva a otra página que no sirve | Suelen ser productos retirados |
| `PARSE` | Datos estructurados rotos o página enorme | Prueba `html` |
| Precio vacío | Importe ambiguo, dos precios juntos o texto al lado | Selector del precio vigente, no del tachado |
| Moneda en conflicto | La constante no coincide con la página | Lee la moneda en vez de fijarla |

## Se deja y se avisa
| Código | Qué significa |
|---|---|
| `UNCONFIRMED_END` | Con navegador no consta que el listado terminara. Los productos leídos valen |
| `HTTP`, `READ_FAILED` | Página caída. Si son pocas, sigue; si son muchas, prueba otro día |
| `TOO_MANY_SKIPPED` | Demasiados productos ilegibles o retirados: revisa antes de proponer |
