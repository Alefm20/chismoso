---
skill: ejemplo-mercado
title: Estudiar un tema con lo que ya se sabe
---

<!-- Plantilla de plan.md por skill. Las seis secciones son obligatorias y van en este orden. -->

## Preguntas
<!-- Lo que se pregunta a la persona antes de empezar (una por línea). -->
- ¿En qué zona?
- ¿Qué aspectos priorizo?

## Pasos
<!-- N. Texto | subagente: <id de SUBAGENT_TYPES> | ola: N (por defecto 1) | depende: pasos anteriores -->
<!-- Máximo 2 pasos por ola; depende solo apunta a pasos anteriores. -->
1. Leer lo que ya se sabe del tema | subagente: ejemplo-lector | ola: 1
2. Investigar la web pública | subagente: investigador-web | ola: 1
3. Evaluar y resumir | subagente: ejemplo-evaluador | ola: 2 | depende: 1,2

## Límites
<!-- tool: tope de llamadas por ejecución. Solo tools del catálogo y nunca external. -->
- knowledge_context: 3
- propose_knowledge: 20

## Presupuesto
- maxClaudeCalls: 6
- maxTurnsPerStep: 20
- maxMinutes: 30

## Riesgos
- Datos duplicados con los ya guardados.
- Datos sin fuente.

## Este plan contempla
- Leer y proponer datos.
- No contempla contactar con nadie.
