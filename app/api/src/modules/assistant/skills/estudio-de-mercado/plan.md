---
skill: estudio-de-mercado
title: Buscar el contexto público de varios mercados
---

## Preguntas
- ¿Qué mercados o categorías (hasta 4)?
- ¿Qué periodo?
- ¿Para qué es el informe: comprar, fijar precios o entender el mercado?

## Pasos
1. Buscar el contexto público del primer mercado en Cuba: normas, disponibilidad, novedades y precios publicados, con dirección y fecha (máximo 12 consultas web) | subagente: investigador-web | ola: 1
2. Buscar lo mismo del segundo mercado (máximo 12 consultas web) | subagente: investigador-web | ola: 1
3. Buscar lo mismo del tercer mercado (máximo 12 consultas web) | subagente: investigador-web | ola: 2
4. Buscar lo mismo del cuarto mercado (máximo 12 consultas web) | subagente: investigador-web | ola: 2

## Límites
<!-- investigador-web no tiene tools de Chismoso: su tope va escrito en cada paso. Un paso por mercado: quita los que sobren. Las cifras guardadas se consultan en la conversación, con los permisos de quien pregunta. -->

## Presupuesto
- maxClaudeCalls: 9
- maxTurnsPerStep: 15
- maxMinutes: 60

## Riesgos
- Si se agota el presupuesto, el plan se detiene: el estudio se da con lo que haya y se dice qué mercado quedó sin contexto.
- Noticias antiguas o sin fecha: se marcan y no sostienen una conclusión.
- Un precio publicado en una noticia no entra en las cifras del estudio.
- Una web que bloquea o no permite la lectura se anota y no se intenta por otro camino.
- El plan sale a la web: en las instrucciones van solo el mercado y el país, nunca nuestras cifras, productos ni planes de compra.

## Este plan contempla
- Leer páginas públicas y devolver hechos con su dirección y su fecha.
- No contempla calcular precios ni tendencias: eso sale de los datos guardados, en la conversación.
- No contempla guardar el informe: se propone después y una persona lo confirma.
