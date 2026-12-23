-- CreateEnum
CREATE TYPE "SourcePurpose" AS ENUM ('JOBS', 'CLIENTS', 'EMPLOYERS');

-- AlterTable
ALTER TABLE "JobSource" ADD COLUMN     "purposes" "SourcePurpose"[] DEFAULT ARRAY[]::"SourcePurpose"[];

-- AlterTable
ALTER TABLE "SearchDefinition" ADD COLUMN     "purpose" "SourcePurpose";

-- Relleno: los portales sirven para buscar trabajo; los mapas y la web,
-- para clientes y empleadores.
UPDATE "JobSource" SET "purposes" = ARRAY['JOBS']::"SourcePurpose"[] WHERE "path" = 'PORTAL';
UPDATE "JobSource" SET "purposes" = ARRAY['CLIENTS', 'EMPLOYERS']::"SourcePurpose"[]
WHERE "path" IN ('OSM', 'GOOGLE_MAPS', 'WEB_PROSPECTING');

-- Búsquedas existentes: el objetivo sale de su vía (OSM guarda la relación
-- en filters; CLIENT → CLIENTS, EMPLOYER → EMPLOYERS).
UPDATE "SearchDefinition" SET "purpose" = 'JOBS' WHERE "path" = 'PORTAL';
UPDATE "SearchDefinition" SET "purpose" = CASE
    WHEN "filters"->>'relationship' = 'EMPLOYER' THEN 'EMPLOYERS'::"SourcePurpose"
    ELSE 'CLIENTS'::"SourcePurpose" END
WHERE "path" IN ('OSM', 'GOOGLE_MAPS', 'WEB_PROSPECTING');
