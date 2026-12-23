---
skill: buscar-empleos
title: Buscar ofertas de empleo con mis búsquedas configuradas
---

## Preguntas
- ¿Qué búsqueda del Centro lanzo, o dejo que elija la que mejor encaje con mi perfil?
- ¿Solo ofertas nuevas o también repaso las ya guardadas?

## Pasos
1. Leer perfil y ofertas guardadas, lanzar la búsqueda del Centro con activador Agente y resumir las mejores | subagente: buscador-empleo | ola: 1

## Límites
- trigger_search: 2

## Presupuesto
- maxClaudeCalls: 3
- maxTurnsPerStep: 12
- maxMinutes: 15

## Riesgos
- Ninguna búsqueda admite el activador Agente o el Centro la rechaza.
- Ofertas duplicadas o caducadas en el resumen.

## Este plan contempla
- Lanzar como máximo 2 búsquedas ya configuradas del Centro y resumir las ofertas.
- No contempla buscar con scraping propio ni usar LinkedIn.
- No contempla enviar candidaturas ni correos.
