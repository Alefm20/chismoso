-- El scraping nunca se programa (CON-009): Tecnoempleo solo admite Manual y
-- Agente. Corrige filas creadas antes con SCHEDULED, y quita SCHEDULED de
-- las búsquedas que la usen.
UPDATE "JobSource" SET "allowedTriggers" = ARRAY['MANUAL', 'AGENT']::"TriggerKind"[]
WHERE "name" = 'Tecnoempleo';

UPDATE "SearchDefinition" d
SET "triggers" = array_remove(d."triggers", 'SCHEDULED'::"TriggerKind"), "frequency" = NULL, "nextRunAt" = NULL
WHERE EXISTS (
  SELECT 1 FROM "SearchDefinitionSource" s JOIN "JobSource" j ON j."id" = s."sourceId"
  WHERE s."searchDefinitionId" = d."id" AND j."name" = 'Tecnoempleo'
);
