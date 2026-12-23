-- Lo que la foto diaria de la tienda (S10) necesita guardar. Solo añade columnas y
-- amplía la tasa: toda columna nueva admite nulo o lleva valor por defecto.
CREATE TYPE "StoreReadState" AS ENUM ('COMPLETA', 'PARCIAL', 'SIN_CONFIGURAR');

ALTER TABLE "store_sync_run" ADD COLUMN     "catalog_state" "StoreReadState",
ADD COLUMN     "inventory_state" "StoreReadState";

ALTER TABLE "store_product" ADD COLUMN     "categories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "has_variants" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "hidden_at" TIMESTAMP(3);

ALTER TABLE "store_product_snapshot" ADD COLUMN     "available" BOOLEAN,
ADD COLUMN     "price_from" DECIMAL(18,4),
ADD COLUMN     "price_from_usd" DECIMAL(18,4),
ADD COLUMN     "price_to" DECIMAL(18,4),
ADD COLUMN     "price_to_usd" DECIMAL(18,4),
ADD COLUMN     "rate_date" DATE,
ADD COLUMN     "rate_series" TEXT,
ADD COLUMN     "warnings" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ALTER COLUMN "rate" SET DATA TYPE DECIMAL(28,10);

-- La tasa inversa lleva 10 decimales.
ALTER TABLE "offer_price_history" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(28,10);
