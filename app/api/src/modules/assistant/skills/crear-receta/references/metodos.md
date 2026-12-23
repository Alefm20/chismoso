# Métodos de lectura

Se elige el primero que dé título y precio completos en el listado o en la ficha.

| Método | Cuándo | De dónde salen los campos | Cuidado con |
|---|---|---|---|
| `json-ld` | Las páginas traen datos estructurados de tipo Product | `json-ld`, rutas con puntos: `offers.price` | En un listado no lleva contenedor (`item.path`). Un producto relacionado no es el de la ficha |
| `html` | El precio está en la página tal como llega | `css` | El navegador añade elementos, como `tbody`, que aquí no existen |
| `json-api` | La propia web pide un JSON público | `json`, rutas con puntos | No abre fichas ni usa sitemap. Un subdominio cuenta como otro sitio |
| `browser` | La página llega sin productos | `css`; con fichas o sitemap, también `json-ld` | Lento, hasta 120 s por página. Los selectores salen de la página ya dibujada |

`constant` vale con todos, pero nunca para título, precio ni SKU.

## Recorrer el sitio
- `none`: todo está en una página.
- `param`: `?page=2`. La primera página se lee tal cual; después, `start` + `step`.
- `next-link`: enlace «Siguiente». Debe apuntar a una sola dirección.
- `sitemap`: abre todas las fichas de esa ruta. Sin `item.path` ni `item.link`. Con muchas fichas, calcula el tiempo: 1000 fichas a 1,5 s son 25 minutos.
- `item.detail: true`: abre la ficha de cada producto del listado. Solo si el listado no trae el precio.

Con `browser`, prefiere `param` si la web da un error 404 después de la última página. Con `next-link` nunca consta que el listado terminó, y lo que falte no cuenta como retirado.

## Importes
- `number`: rechaza lo ambiguo («1.234»). Es lo más seguro si el sitio siempre pone decimales.
- `number-dot-decimal`: 1,234.56. `number-comma-decimal`: 1.234,56.
- `currency`: solo para el campo moneda. Si la página dice una moneda y la constante otra, el producto queda sin precio.
- La conversión va siempre la última.
- `priceRange` descarta importes absurdos. Ponlo ancho.
