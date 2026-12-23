---
skill: prospectar-clientes
title: Prospectar y clasificar posibles clientes
---

## Preguntas
- ¿Qué sector o tipo de negocio?
- ¿En qué zona (CDMX, zona metropolitana o remoto)?
- ¿Qué ofrezco: app, web o automatización?

## Pasos
1. Prospectar el sector y la zona, cualificar candidatas con evidencia y guardar las que encajen como CLIENT | subagente: clasificador-clientes | ola: 1
2. Evaluar a fondo las mejores y puntuarlas con la rúbrica | subagente: evaluador-empresa | ola: 2 | depende: 1

## Límites
- start_web_search: 2
- run_osm_search: 2
- create_company_target: 15
- update_company_research: 20
- enrich_company: 10
- update_company_target: 15

## Presupuesto
- maxClaudeCalls: 6
- maxTurnsPerStep: 20
- maxMinutes: 30

## Riesgos
- Cadenas o negocios cerrados guardados como candidatos.
- Necesidad supuesta marcada como demostrada.
- Contactos sin fuente.

## Este plan contempla
- Buscar, cualificar, guardar y puntuar empresas como CLIENT.
- No contempla preparar ni enviar correos: eso lo hace la persona después, desde el chat.
- No contempla LinkedIn salvo páginas de empresa.
