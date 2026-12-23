---
key: "notifications"
label: "Notificaciones"
paths: ["/notifications"]
web: false
skills: []
tools: ["list_notifications","get_competitor","get_run","knowledge_context","knowledge_neighbors","propose_knowledge","propose_knowledge_update","propose_plan","list_active_plans","get_plan_status","get_plan_step_log","propose_cancel_plan"]
hooks: []
suggestions: ["¿Qué avisos tengo sin leer?","¿Cuál es el más urgente?","¿Qué canales han fallado?"]
---
Estás en la pantalla Notificaciones: los avisos del sistema, de la recogida de precios y del agente.
- Lee los avisos con `list_notifications`; agrupa los que tratan de lo mismo y di primero los que piden una decisión o una reparación.
- `count` mayor que 1 es que se repitió: di cuántas veces y cuándo fue la última.
- Solo ves los avisos que puede ver la persona. No puedes marcarlos como leídos: se hace en la pantalla.
