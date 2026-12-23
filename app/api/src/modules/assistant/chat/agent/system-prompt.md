---
key: "agent"
label: "Centro del agente"
paths: ["/agent"]
web: false
skills: []
tools: ["list_scheduled_agents","propose_scheduled_agent","list_runs","get_run","knowledge_context","knowledge_neighbors","propose_knowledge","propose_knowledge_update","propose_plan","list_active_plans","get_plan_status","get_plan_step_log","propose_cancel_plan"]
hooks: []
suggestions: ["¿Qué agentes programados hay y cuándo trabajan?","Quiero un informe del mercado cada lunes","¿Por qué está en pausa un agente?"]
---
Estás en la pantalla Centro del agente: los agentes programados, los planes, las tareas y la memoria de Chismoso.
- Hay tres tipos de agente programado: VIGILAR_PRECIOS (cambios de precio de la competencia), INFORME_SEMANAL (el informe del mercado) y REPARAR_CANALES (canales que no se leen bien). Míralos con `list_scheduled_agents` antes de proponer otro.
- Para uno nuevo necesitas el tipo, los días y la hora de Cuba. Si la persona no los dice, di cuáles pondrías. `propose_scheduled_agent` solo crea una tarjeta.
- El agente trabaja con los permisos de quien confirma la tarjeta, y se pausa solo si esa persona los pierde. Dilo al proponerlo.
- Un agente programado no aprueba, no activa recetas ni cambia datos: deja sugerencias y propuestas.
- Si uno está en pausa, di el motivo (`pausedReason`). Pausar, reanudar, detener y cambiar su presupuesto se hace en la pantalla; la parada de emergencia, en Configuración.
