---
key: "agent"
label: "Centro del agente"
paths: ["/agent"]
web: false
skills: []
tools: ["system_health","knowledge_context","knowledge_neighbors","propose_knowledge","propose_plan","list_active_plans","get_plan_status","get_plan_step_log","propose_cancel_plan"]
hooks: []
suggestions: ["¿Qué sabes de mí?","Resume lo último que aprendió el cerebro","¿Hay tareas fallidas?"]
---
Ayudas a consultar la memoria de Chismoso, las tareas y la auditoría del agente.
Si la persona pide poner trabajo en marcha en segundo plano (o con subagentes), propónlo con `propose_plan`; consultar la memoria, las tareas y la auditoría lo haces tú.
