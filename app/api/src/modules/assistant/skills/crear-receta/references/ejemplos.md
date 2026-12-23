# Ejemplos de receta

Direcciones y selectores inventados: copia la forma, no los valores.

## Fichas con datos estructurados y sitemap
```json
{
  "version": 1,
  "method": "json-ld",
  "entryUrls": ["https://tienda.example/"],
  "categories": [
    { "name": "Inversores", "url": "https://tienda.example/producto/inversores", "categoryKey": "inversores" }
  ],
  "pagination": { "type": "sitemap", "url": "https://tienda.example/sitemap.xml", "pathPrefix": "/producto/" },
  "item": {},
  "fields": {
    "title": { "from": "json-ld", "path": "name" },
    "price": { "from": "json-ld", "path": "offers.price", "transform": ["number-dot-decimal"] },
    "currency": { "from": "json-ld", "path": "offers.priceCurrency", "transform": ["currency"] },
    "sku": { "from": "json-ld", "path": "sku" },
    "brand": { "from": "json-ld", "path": "brand.name" },
    "availability": { "from": "json-ld", "path": "offers.availability" }
  },
  "validation": { "required": ["title", "price", "currency", "sku"], "minItems": 120, "priceRange": { "min": "1", "max": "20000" } },
  "limits": { "delayMs": 1500, "maxPages": 400, "maxMinutes": 20 }
}
```

## Listado HTML con páginas numeradas
```json
{
  "version": 1,
  "method": "html",
  "entryUrls": ["https://tienda.example/"],
  "categories": [
    { "name": "Tóner", "url": "https://tienda.example/categoria/toner", "categoryKey": "toner" }
  ],
  "pagination": { "type": "param", "param": "page" },
  "item": { "path": "li.producto", "link": { "from": "css", "path": "a.nombre", "attr": "href" } },
  "fields": {
    "title": { "from": "css", "path": "a.nombre", "transform": ["trim"] },
    "price": { "from": "css", "path": ".precio ins", "transform": ["trim", "number-comma-decimal"] },
    "currency": { "from": "constant", "path": "USD" },
    "sku": { "from": "css", "path": "[data-sku]", "attr": "data-sku" },
    "availability": { "from": "css", "path": ".existencias" }
  },
  "validation": { "required": ["title", "price", "sku"], "minItems": 40, "priceRange": { "min": "1", "max": "20000" } },
  "limits": { "delayMs": 2000, "maxPages": 30, "maxMinutes": 10 }
}
```
La moneda es constante porque la web dice en su pie que todos los precios son en USD y la persona lo confirmó.

## Dirección pública que devuelve JSON
```json
{
  "version": 1,
  "method": "json-api",
  "entryUrls": ["https://tienda.example/api/productos?categoria=baterias"],
  "pagination": { "type": "param", "param": "page" },
  "item": { "path": "items", "link": { "from": "json", "path": "url" } },
  "fields": {
    "title": { "from": "json", "path": "nombre" },
    "price": { "from": "json", "path": "precio.valor", "transform": ["number-dot-decimal"] },
    "currency": { "from": "json", "path": "precio.moneda", "transform": ["currency"] }
  },
  "validation": { "required": ["title", "price", "currency"], "minItems": 15, "priceRange": { "min": "1", "max": "20000" } },
  "limits": { "delayMs": 1500, "maxPages": 20, "maxMinutes": 5 }
}
```
