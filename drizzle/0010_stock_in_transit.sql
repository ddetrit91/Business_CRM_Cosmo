-- Тип пересоздаётся, а не дополняется: все миграции идут одной транзакцией, и значение,
-- добавленное через ADD VALUE, в ней же использовать нельзя.
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_write_off_reason";--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_not_empty";--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_lot_known";--> statement-breakpoint
ALTER TYPE "public"."movement_type" RENAME TO "movement_type_old";--> statement-breakpoint
CREATE TYPE "public"."movement_type" AS ENUM('receipt', 'reserve', 'release', 'shipment', 'sale', 'delivery_return', 'customer_return', 'write_off', 'adjustment');--> statement-breakpoint
ALTER TABLE "stock_movements" ALTER COLUMN "type" SET DATA TYPE "public"."movement_type" USING "type"::text::"public"."movement_type";--> statement-breakpoint
DROP TYPE "public"."movement_type_old";--> statement-breakpoint
ALTER TABLE "stock_levels" DROP CONSTRAINT "stock_levels_consistent";--> statement-breakpoint
ALTER TABLE "stock_levels" ADD COLUMN "in_transit" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "in_transit_delta" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Прежние выдачи и приёмы с доставки: сами записи не меняются, заполняется только новый столбец.
ALTER TABLE "stock_movements" DISABLE TRIGGER "stock_movements_append_only";--> statement-breakpoint
UPDATE "stock_movements" SET "in_transit_delta" = -"on_hand_delta" WHERE "type" IN ('shipment', 'delivery_return');--> statement-breakpoint
ALTER TABLE "stock_movements" ENABLE TRIGGER "stock_movements_append_only";--> statement-breakpoint
-- Уже доставленное становится проданным на дату доставки.
INSERT INTO "stock_movements" ("product_id", "lot_id", "type", "in_transit_delta", "order_id", "actor_id", "created_at")
SELECT m."product_id", m."lot_id", 'sale', -sum(m."in_transit_delta"), o."id",
  coalesce((SELECT e."actor_id" FROM "order_events" e WHERE e."order_id" = o."id" AND e."type" = 'delivered' ORDER BY e."id" DESC LIMIT 1), o."owner_id"),
  coalesce(o."delivered_at", now())
FROM "stock_movements" m JOIN "orders" o ON o."id" = m."order_id"
WHERE o."status" = 'delivered' AND m."type" IN ('shipment', 'delivery_return')
GROUP BY o."id", m."product_id", m."lot_id"
HAVING sum(m."in_transit_delta") > 0
ORDER BY o."delivered_at", o."id";--> statement-breakpoint
UPDATE "stock_levels" l SET "in_transit" = (SELECT coalesce(sum(m."in_transit_delta"), 0) FROM "stock_movements" m WHERE m."product_id" = l."product_id");--> statement-breakpoint
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_consistent" CHECK ("stock_levels"."reserved" >= 0 and "stock_levels"."reserved" <= "stock_levels"."on_hand" and "stock_levels"."in_transit" >= 0);--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_write_off_reason" CHECK (("stock_movements"."type" = 'write_off') = ("stock_movements"."reason" is not null));--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_not_empty" CHECK ("stock_movements"."on_hand_delta" <> 0 or "stock_movements"."reserved_delta" <> 0 or "stock_movements"."in_transit_delta" <> 0);--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_lot_known" CHECK (("stock_movements"."on_hand_delta" = 0 and "stock_movements"."in_transit_delta" = 0) or "stock_movements"."lot_id" is not null);
