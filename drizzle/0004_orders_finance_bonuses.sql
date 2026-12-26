CREATE TYPE "public"."bonus_type" AS ENUM('accrual', 'spend', 'restore', 'clawback', 'expire', 'manual');--> statement-breakpoint
CREATE TYPE "public"."delivery_status" AS ENUM('assigned', 'in_transit', 'delivered', 'failed', 'returned', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."finance_type" AS ENUM('charge', 'charge_adjustment', 'charge_reversal', 'return_credit', 'payment', 'refund', 'correction');--> statement-breakpoint
CREATE TYPE "public"."order_event_type" AS ENUM('confirmed', 'changed', 'packing', 'shipped', 'delivered', 'cancelled', 'payment', 'refund', 'correction', 'transferred');--> statement-breakpoint
CREATE TYPE "public"."order_source" AS ENUM('employee', 'portal');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('draft', 'confirmed', 'packing', 'shipping', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('cash', 'card_terminal', 'bank_transfer', 'online');--> statement-breakpoint
CREATE TYPE "public"."payment_plan" AS ENUM('prepaid', 'cash_on_delivery', 'credit');--> statement-breakpoint
CREATE TYPE "public"."recipient_type" AS ENUM('client', 'other');--> statement-breakpoint
CREATE TABLE "bonus_transactions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bonus_transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"client_id" uuid NOT NULL,
	"order_id" uuid,
	"type" "bonus_type" NOT NULL,
	"delta" bigint NOT NULL,
	"percent" integer,
	"comment" text,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bonus_transactions_not_empty" CHECK ("bonus_transactions"."delta" <> 0)
);
--> statement-breakpoint
CREATE TABLE "cash_handovers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"courier_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"comment" text,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_handovers_positive" CHECK ("cash_handovers"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"courier_id" uuid NOT NULL,
	"status" "delivery_status" NOT NULL,
	"picked_up_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"recipient_type" "recipient_type",
	"recipient_name" text,
	"proof_comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "finance_transactions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"type" "finance_type" NOT NULL,
	"charge_delta" bigint DEFAULT 0 NOT NULL,
	"paid_delta" bigint DEFAULT 0 NOT NULL,
	"order_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"method" "payment_method",
	"cash_holder_id" uuid,
	"related_id" uuid,
	"comment" text,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_transactions_seq_unique" UNIQUE("seq"),
	CONSTRAINT "finance_transactions_one_side" CHECK (("finance_transactions"."charge_delta" = 0) <> ("finance_transactions"."paid_delta" = 0)),
	CONSTRAINT "finance_transactions_method" CHECK ("finance_transactions"."type" not in ('payment', 'refund') or "finance_transactions"."method" is not null),
	CONSTRAINT "finance_transactions_cash" CHECK ("finance_transactions"."cash_holder_id" is null or "finance_transactions"."method" = 'cash')
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "order_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"order_id" uuid NOT NULL,
	"type" "order_event_type" NOT NULL,
	"data" jsonb NOT NULL,
	"comment" text,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"sku" text NOT NULL,
	"name_ru" text NOT NULL,
	"name_uz" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" bigint NOT NULL,
	"line_total" bigint NOT NULL,
	"line_net" bigint NOT NULL,
	"line_bonus" bigint NOT NULL,
	"unit_cost" bigint,
	CONSTRAINT "order_items_valid" CHECK ("order_items"."quantity" > 0 and "order_items"."unit_price" >= 0 and "order_items"."line_net" >= 0 and "order_items"."line_bonus" >= 0),
	CONSTRAINT "order_items_total_matches" CHECK ("order_items"."line_total" = "order_items"."quantity" * "order_items"."unit_price")
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "orders_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"client_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"source" "order_source" DEFAULT 'employee' NOT NULL,
	"status" "order_status" DEFAULT 'draft' NOT NULL,
	"items_total" bigint NOT NULL,
	"discount_amount" bigint DEFAULT 0 NOT NULL,
	"bonus_spent" bigint DEFAULT 0 NOT NULL,
	"delivery_fee" bigint DEFAULT 0 NOT NULL,
	"total" bigint NOT NULL,
	"payment_plan" "payment_plan" NOT NULL,
	"address" text,
	"landmark" text,
	"comment" text,
	"cancel_reason" text,
	"confirmed_at" timestamp with time zone,
	"shipped_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_number_unique" UNIQUE("number"),
	CONSTRAINT "orders_not_negative" CHECK ("orders"."discount_amount" >= 0 and "orders"."bonus_spent" >= 0 and "orders"."delivery_fee" >= 0 and "orders"."total" >= 0),
	CONSTRAINT "orders_total_matches" CHECK ("orders"."total" = "orders"."items_total" - "orders"."discount_amount" - "orders"."bonus_spent" + "orders"."delivery_fee"),
	CONSTRAINT "orders_cancel_reason" CHECK (("orders"."status" = 'cancelled') = ("orders"."cancel_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "order_id" uuid;--> statement-breakpoint
ALTER TABLE "bonus_transactions" ADD CONSTRAINT "bonus_transactions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bonus_transactions" ADD CONSTRAINT "bonus_transactions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bonus_transactions" ADD CONSTRAINT "bonus_transactions_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_courier_id_employees_id_fk" FOREIGN KEY ("courier_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_courier_id_employees_id_fk" FOREIGN KEY ("courier_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_cash_holder_id_employees_id_fk" FOREIGN KEY ("cash_holder_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_owner_id_employees_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bonus_transactions_client_idx" ON "bonus_transactions" USING btree ("client_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "bonus_transactions_one_accrual" ON "bonus_transactions" USING btree ("order_id") WHERE "bonus_transactions"."type" = 'accrual';--> statement-breakpoint
CREATE INDEX "cash_handovers_courier_idx" ON "cash_handovers" USING btree ("courier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deliveries_attempt" ON "deliveries" USING btree ("order_id","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "deliveries_one_open" ON "deliveries" USING btree ("order_id") WHERE "deliveries"."status" in ('assigned', 'in_transit', 'failed');--> statement-breakpoint
CREATE INDEX "deliveries_courier_idx" ON "deliveries" USING btree ("courier_id","status");--> statement-breakpoint
CREATE INDEX "finance_transactions_order_idx" ON "finance_transactions" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "finance_transactions_client_idx" ON "finance_transactions" USING btree ("client_id","seq");--> statement-breakpoint
CREATE INDEX "finance_transactions_holder_idx" ON "finance_transactions" USING btree ("cash_holder_id") WHERE "finance_transactions"."cash_holder_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "finance_transactions_reversed_once" ON "finance_transactions" USING btree ("related_id") WHERE "finance_transactions"."type" = 'correction';--> statement-breakpoint
CREATE INDEX "order_events_order_idx" ON "order_events" USING btree ("order_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_items_one_product" ON "order_items" USING btree ("order_id","product_id");--> statement-breakpoint
CREATE INDEX "order_items_product_idx" ON "order_items" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "orders_owner_idx" ON "orders" USING btree ("owner_id","status","created_at");--> statement-breakpoint
CREATE INDEX "orders_client_idx" ON "orders" USING btree ("client_id","created_at");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;