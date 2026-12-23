# Marca VigIA en la aplicación

Para quien diseñe o programe pantallas. Resume el manual de marca de VigIA (Ingenius Tecnologías) y dice cómo se aplica aquí.

## Nombre

- Se escribe **VigIA**: une «vigía» con «IA». Ni «Vigia» ni «VIGIA».
- En pantalla, «IA» va en otro color. Usa `BrandName` (`app/web/src/components/app/brand-name.tsx`); no lo escribas a mano.
- Principio: «VigIA propone. Usted decide.»
- Tono: breve, claro y con datos, sin alarmismo. La aplicación tutea; el lema se conserva tal cual.
- «chismoso» sigue siendo el nombre técnico de la base, las imágenes y el repositorio. No se ve en las pantallas.

## Colores

| Color | Valor | En claro | En oscuro |
|---|---|---|---|
| Azul noche | `#000A3F` | Texto | Menú, tarjetas y ventanas |
| Negro | `#000000` | — | Fondo |
| Turquesa VigIA | `#02F1E4` | Solo de adorno | Botones, enlaces e «IA» |
| Petróleo | `#007D73` | Botones, enlaces e «IA» | — |
| Blanco | `#FFFFFF` | Tarjetas | — |

El turquesa no se lee sobre blanco (contraste 1,4:1), por eso en claro manda el petróleo (5:1 con texto blanco). En oscuro, el fondo es negro y el azul queda para el menú, las tarjetas y las ventanas, un punto más claro (`#040E45`) para que se distingan.

La opción elegida del menú lleva el icono turquesa (`text-brand`) sobre azul noche, como el icono de la aplicación.

Todos están en `app/web/src/app/globals.css`. En los componentes usa los nombres (`bg-primary`, `text-muted-foreground`…), nunca el valor. Los avisos en ámbar y los errores en rojo no son de la marca y no cambian.

## Letra

Space Grotesk en títulos y textos. Los códigos, en Geist Mono.

## Icono y personaje

- Icono: «iA» turquesa sobre azul noche, en `app/web/src/app/icon.png`.
- Vigi, el búho asistente, todavía no sale en la aplicación: hace falta su archivo original.
