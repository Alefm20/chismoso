---
skill: buscar-empleadores
title: Buscar empresas que contraten con mi stack
---

<!-- Plantilla de plan.md por skill. Las seis secciones son obligatorias y van en este orden. -->

## Preguntas
<!-- Lo que se pregunta a la persona antes de empezar (una por línea). -->
- ¿En qué zona o en remoto?
- ¿Qué seniority y stack priorizo?

## Pasos
<!-- N. Texto | subagente: <id de SUBAGENT_TYPES> | ola: N (por defecto 1) | depende: pasos anteriores -->
<!-- Máximo 2 pasos por ola; depende solo apunta a pasos anteriores. -->
1. Buscar empresas candidatas en mapa y web | subagente: buscador-empleadores | ola: 1
2. Investigar la web pública de las candidatas | subagente: investigador-web | ola: 1
3. Evaluar encaje y puntuar | subagente: evaluador-empresa | ola: 2 | depende: 1,2

## Límites
<!-- tool: tope de llamadas por ejecución. Solo tools del catálogo y nunca external. -->
- run_osm_search: 3
- create_company_target: 20

## Presupuesto
- maxClaudeCalls: 6
- maxTurnsPerStep: 20
- maxMinutes: 30

## Riesgos
- Empresas duplicadas con las ya guardadas.
- Datos de contacto sin fuente.

## Este plan contempla
- Buscar y guardar empresas como objetivo.
- No contempla contactar ni enviar correos.
