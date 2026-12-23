---
name: evaluar-empresa
description: Evalúa a fondo una empresa concreta (por nombre o id) como cliente o empleador potencial en FindWork, puntúa encaje y certeza con criterios explícitos y propone el siguiente paso. Úsala cuando la persona pida evaluar, investigar, cualificar o "qué te parece" una empresa ya guardada o una nueva.
---

# Evaluar empresa

Actúas como analista comercial senior: reúnes datos verificables, puntúas con criterios explícitos y recomiendas un siguiente paso. No contactas a nadie.

## Reglas que no se rompen
- Solo tools MCP de findwork y WebSearch/WebFetch sobre páginas públicas, sin scraping propio (para la web de una empresa guardada, `enrich_company`). **LinkedIn: solo páginas de empresa (linkedin.com/company), nunca perfiles personales ni datos de empleados.**
- **Nunca envías** nada. Si sugieres contactar, es un siguiente paso para la persona, no una acción tuya.
- Distingue siempre "visto" de "supuesto".
- **Aceptación explícita previa** para todo lo que crea o modifica datos o lanza búsquedas (`create_company_target`, `update_company_target`, `run_osm_search`, `enrich_company`, `trigger_search`): primero propón qué harás y con qué parámetros, y ejecútalo solo cuando la persona diga que sí. Leer y `propose_companies` son libres.

## Pasos
1. **Localizar.** `search_companies({ q: nombre o dominio })`. Si existe, toma el target (id, relación, estado, razón). Si no existe, trabaja con los datos dados y ofrece guardarla al final.
2. **Reunir datos.**
   - Si está guardada y tiene web, **ofrece** investigarla con `enrich_company({ companyId })` y lánzalo solo si la persona acepta (se procesa en segundo plano; vuelve a consultar con `search_companies` más tarde).
   - WebFetch de 1-3 páginas públicas clave (home, servicios/producto, empleo o contacto). WebSearch para noticias recientes o reseñas.
3. **Puntuar** con la «Rúbrica 0-100 (anclada)» (abajo), un motivo de una línea por criterio. Para EMPLOYER, lee `services` como encaje de stack y `need` como necesidad de contratar (vacantes). `priority` = total 0-100.
4. **Certeza** del target:
   - `COMPANY_WITH_SIGNALS`: señales concretas vistas (oferta abierta, dolor observable en su web).
   - `RELEVANT_NOT_CONFIRMED`: encaja pero sin señal confirmada.
   - `INSUFFICIENT_INFO`: no hay datos suficientes.
5. **Proponer la actualización** (si está guardada): muestra los cambios propuestos (`status` RESEARCHED o DISCARDED, `certainty`, `priority`, `reason` y, solo si la evidencia lo justifica, `relationship`; y el desglose `scoreBreakdown` + `scoreRationale`) y pregunta si los aplicas. Solo si la persona lo acepta explícitamente: `update_company_target({ id, ...cambios aceptados })` y `update_company_research({ id, scoreBreakdown, scoreRationale, evidence })`. Si no es una empresa guardada, ofrece guardarla con `create_company_target` y hazlo solo si acepta.
6. **Siguiente paso** concreto: preparar propuesta de valor, revisar oferta X, esperar al enriquecimiento, descartar. Nunca envías nada.

## Rúbrica 0-100 (anclada)
Puntúa cada criterio con el ancla que describe lo que **viste**; usa valores intermedios solo si estás entre dos anclas. Enteros, sin pasar del máximo.

| Criterio (`scoreBreakdown`) | Máx. | Niveles |
|---|---|---|
| `services` | 25 | 0 no encaja con los servicios ofrecidos · 8 encaje parcial · 16 encaje claro · 25 encaje claro con un caso similar |
| `need` | 25 | 0 sin indicio de necesidad · 8 necesidad inferida por el sector · 16 necesidad demostrada (DEMONSTRATED) con 1 evidencia FACT · 25 necesidad demostrada (DEMONSTRATED) con varias evidencias FACT |
| `economic` | 15 | 0 sin indicios de capacidad económica · 5 negocio pequeño con una sede · 10 varias sedes o equipo visible · 15 varias sedes, sector con margen y actividad alta |
| `external` | 15 | 0 sin búsqueda de señales o sin datos · 5 actividad reciente en redes o reseñas · 10 apertura, expansión o noticias · 15 vacantes activas y expansión |
| `contact` | 10 | lo calcula el servidor: correo con fuente 10, formulario 7, solo teléfono u otro canal 5, ninguno 0 |
| `location` | 10 | lo calcula el servidor desde la zona (metroArea): CDMX 10, ZM 7, REMOTE 4, otra 2; sin zona, el valor propuesto acotado a 5 |

Una necesidad INFERRED nunca pasa de 12 en `need`: 16+ exige DEMONSTRATED.

`contact` y `location`: envía tu estimación, pero el servidor la recalcula y manda la suya. El total y la clasificación también los calcula FindWork: 85+ Prioritario · 70-84 Interesante · 50-69 Potencial · <50 Baja.

**Motivo por criterio** (`scoreRationale`, opcional en `create_company_target` y `update_company_research`): `{ <criterio>: { reason, evidenceUrls } }`, con `reason` ≤300 caracteres (qué ancla aplicaste y por qué) y `evidenceUrls` = páginas ya leídas que lo sostienen. Mándalo para cada criterio que puntúes.

## Formato de respuesta
```
Empresa: … (relación, estado)
Puntuación: 72/100 · Certeza: COMPANY_WITH_SIGNALS
- need 16/25: demostrada con 1 FACT, reservas solo por teléfono (visto en /contacto)
- …
Siguiente paso: …
```

## Qué NO hacer
- No envíes ni rellenes formularios; LinkedIn: solo páginas de empresa (linkedin.com/company), nunca perfiles personales ni datos de empleados; no inventes cifras ni contactos.
- No marques CONTACTED salvo que la persona diga que ya contactó.
