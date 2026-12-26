CREATE TYPE "public"."delivery_fail_reason" AS ENUM('no_answer', 'refused', 'wrong_address', 'no_money', 'other');--> statement-breakpoint
ALTER TYPE "public"."order_event_type" ADD VALUE 'delivery_assigned';--> statement-breakpoint
ALTER TYPE "public"."order_event_type" ADD VALUE 'delivery_unassigned';--> statement-breakpoint
ALTER TYPE "public"."order_event_type" ADD VALUE 'delivery_failed';--> statement-breakpoint
ALTER TYPE "public"."order_event_type" ADD VALUE 'delivery_returned';--> statement-breakpoint
CREATE TABLE "delivery_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_addresses" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "client_addresses" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "planned_on" date;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "planned_from" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "planned_to" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "courier_note" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "landmark" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "fail_reason" "delivery_fail_reason";--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "fail_comment" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "longitude" double precision;--> statement-breakpoint
-- Прежние доставки: день берётся по Ташкенту, адрес — из заказа.
UPDATE "deliveries" d SET "planned_on" = (d."created_at" AT TIME ZONE 'Asia/Tashkent')::date, "address" = o."address", "landmark" = o."landmark" FROM "orders" o WHERE o."id" = d."order_id";--> statement-breakpoint
ALTER TABLE "deliveries" ALTER COLUMN "planned_on" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_photos" ADD CONSTRAINT "delivery_photos_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_photos" ADD CONSTRAINT "delivery_photos_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_photos_delivery_idx" ON "delivery_photos" USING btree ("delivery_id");--> statement-breakpoint
CREATE INDEX "deliveries_day_idx" ON "deliveries" USING btree ("planned_on");--> statement-breakpoint
ALTER TABLE "client_addresses" ADD CONSTRAINT "client_addresses_point" CHECK (("client_addresses"."latitude" is null) = ("client_addresses"."longitude" is null) and ("client_addresses"."latitude" is null or ("client_addresses"."latitude" between -90 and 90 and "client_addresses"."longitude" between -180 and 180)));--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_point" CHECK (("deliveries"."latitude" is null) = ("deliveries"."longitude" is null) and ("deliveries"."latitude" is null or ("deliveries"."latitude" between -90 and 90 and "deliveries"."longitude" between -180 and 180)));--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_fail_reason" CHECK (("deliveries"."status" in ('failed', 'returned')) = ("deliveries"."fail_reason" is not null));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_point" CHECK (("orders"."latitude" is null) = ("orders"."longitude" is null) and ("orders"."latitude" is null or ("orders"."latitude" between -90 and 90 and "orders"."longitude" between -180 and 180)));