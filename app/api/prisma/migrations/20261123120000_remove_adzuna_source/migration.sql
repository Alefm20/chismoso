-- Retira la fuente Adzuna (su API pasó a ser de pago). Solo se borra si no
-- tiene ofertas ni ejecuciones; si las tuviera, se desactiva en su lugar.
DELETE FROM "SearchDefinitionSource"
WHERE "sourceId" IN (SELECT "id" FROM "JobSource" WHERE "name" = 'Adzuna')
  AND NOT EXISTS (SELECT 1 FROM "JobOpportunity" o JOIN "JobSource" s ON s."id" = o."sourceId" WHERE s."name" = 'Adzuna')
  AND NOT EXISTS (SELECT 1 FROM "DiscoveryRun" r JOIN "JobSource" s ON s."id" = r."sourceId" WHERE s."name" = 'Adzuna');

DELETE FROM "JobSource" s
WHERE s."name" = 'Adzuna'
  AND NOT EXISTS (SELECT 1 FROM "JobOpportunity" o WHERE o."sourceId" = s."id")
  AND NOT EXISTS (SELECT 1 FROM "DiscoveryRun" r WHERE r."sourceId" = s."id")
  AND NOT EXISTS (SELECT 1 FROM "SearchDefinitionSource" d WHERE d."sourceId" = s."id");

UPDATE "JobSource" SET "enabled" = false WHERE "name" = 'Adzuna';
