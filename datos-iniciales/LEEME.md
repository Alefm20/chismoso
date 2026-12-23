# Datos iniciales

Copia aquí los Excel de precios de la competencia (`.xlsx`) antes de arrancar. `docker compose up -d` los carga solo, con sus competencias, ofertas y precios.

- Cada archivo se carga una vez. Reiniciar no lo repite ni deshace lo que cambies después en la aplicación.
- Para añadir otro, cópialo aquí y ejecuta `docker compose up -d`.
- El contenedor los lee con otro usuario: `chmod 644 datos-iniciales/*.xlsx`.
- Git ignora los Excel y no entran en las imágenes. Llévalos al servidor aparte, por ejemplo con `scp`.
