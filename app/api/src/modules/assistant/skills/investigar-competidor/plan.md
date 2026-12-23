---
skill: investigar-competidor
title: Investigar competencias en fuentes públicas
---

## Preguntas
- ¿Qué competencias investigo (nombre o web de cada una)?
- ¿En qué provincia están, si el nombre es corriente?
- ¿Qué te interesa más: qué venden, dónde se anuncian o cómo entregan?

## Pasos
1. Investigar la primera mitad de las competencias: web oficial, provincia, qué vende, dónde se anuncia y cómo entrega, con la dirección y la fecha de cada dato (máximo 12 consultas web) | subagente: investigador-web | ola: 1
2. Investigar la segunda mitad con el mismo detalle (máximo 12 consultas web) | subagente: investigador-web | ola: 1

## Límites
<!-- investigador-web no tiene tools de Chismoso: su tope va escrito en cada paso. Con una sola competencia, deja solo el paso 1. Hasta 4 competencias por plan. -->

## Presupuesto
- maxClaudeCalls: 5
- maxTurnsPerStep: 15
- maxMinutes: 30

## Riesgos
- Si se agota el presupuesto, el plan se detiene y lo que falte queda sin investigar: se dice cuáles y no se rellena.
- Dos negocios con el mismo nombre: sin un segundo dato que coincida, se deja como dudoso.
- Una web que bloquea o no permite la lectura se anota y no se intenta por otro camino.
- El plan lo lee quien lo pide y sale a la web: en las instrucciones van solo nombres, webs y provincias públicas, nunca datos nuestros.

## Este plan contempla
- Leer páginas públicas y devolver datos con su dirección y su fecha.
- No contempla guardar nada: al terminar, el asistente propone cada ficha y una persona la confirma.
- No contempla recoger precios, contactar con nadie ni anotar teléfonos o nombres de particulares.
