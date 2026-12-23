---
skill: evaluar-empresa
title: Evaluar empresas guardadas
---

## Preguntas
- ¿Qué empresas evalúo (nombres o filtro)?
- ¿Como cliente o como empleador?

## Pasos
1. Investigar en la web pública las empresas indicadas | subagente: investigador-web | ola: 1
2. Puntuar encaje y certeza con la rúbrica y guardar la evaluación | subagente: evaluador-empresa | ola: 2 | depende: 1

## Límites
- enrich_company: 10
- update_company_research: 10
- update_company_target: 10

## Presupuesto
- maxClaudeCalls: 5
- maxTurnsPerStep: 15
- maxMinutes: 25

## Riesgos
- Datos de la web sin verificar tratados como hechos.
- Puntuación sin la búsqueda de señales externas.

## Este plan contempla
- Investigar, puntuar y actualizar estado y certeza de las empresas ya guardadas indicadas.
- No contempla crear empresas nuevas ni contactar a nadie.
