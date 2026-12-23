---
skill: emparejar-productos
title: Comprobar fichas técnicas públicas para emparejar
---

## Preguntas
- ¿Qué marcas y modelos compruebo (hasta 12)?
- ¿Qué dato decide en cada uno: potencia, capacidad, longitud, páginas o voltaje?

## Pasos
1. Buscar la ficha técnica pública de la primera mitad de los modelos, mejor la del fabricante: medida, voltaje y variantes, con su dirección (máximo 12 consultas web) | subagente: investigador-web | ola: 1
2. Buscar lo mismo de la segunda mitad (máximo 12 consultas web) | subagente: investigador-web | ola: 1

## Límites
<!-- investigador-web no tiene tools de Chismoso: su tope va escrito en cada paso. La cola y nuestros productos se consultan en la conversación, con los permisos de quien pregunta. -->

## Presupuesto
- maxClaudeCalls: 5
- maxTurnsPerStep: 15
- maxMinutes: 30

## Riesgos
- Si se agota el presupuesto, el plan se detiene y los modelos sin comprobar siguen como dudosos.
- El mismo modelo puede tener variantes con otra medida: se dan todas, no se elige una.
- Una ficha de una tienda puede estar mal: se indica si no es del fabricante.
- El plan sale a la web: en las instrucciones van solo marcas y modelos, nunca precios, existencias, SKU nuestros ni de quién es la oferta.

## Este plan contempla
- Leer fichas técnicas públicas y devolver cada medida con su dirección.
- No contempla unir ofertas: al terminar, el asistente propone y una persona confirma.
- No contempla cambiar productos ni leer precios.
