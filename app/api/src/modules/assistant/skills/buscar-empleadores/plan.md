---
skill: buscar-empleadores
title: Buscar empresas que contraten con mi stack
---

## Preguntas
- ¿En qué zona o en remoto?
- ¿Qué seniority y stack priorizo?
- ¿Cuántas empresas quieres como máximo?

## Pasos
1. Buscar empresas candidatas en mapa y web, sin duplicar las guardadas, y guardarlas como objetivo EMPLOYER | subagente: buscador-empleadores | ola: 1
2. Evaluar encaje y certeza de las guardadas y puntuarlas | subagente: evaluador-empresa | ola: 2 | depende: 1

## Límites
- start_web_search: 2
- run_osm_search: 2
- create_company_target: 15
- enrich_company: 10
- update_company_research: 15
- update_company_target: 15

## Presupuesto
- maxClaudeCalls: 6
- maxTurnsPerStep: 20
- maxMinutes: 30

## Riesgos
- Empresas duplicadas con las ya guardadas.
- Certeza alta sin oferta abierta vista.
- El Centro rechaza la búsqueda web del agente.

## Este plan contempla
- Buscar y guardar empresas como objetivo EMPLOYER, enriquecerlas y puntuarlas.
- No contempla LinkedIn ni scraping masivo.
- No contempla contactar, enviar correos ni candidaturas.
