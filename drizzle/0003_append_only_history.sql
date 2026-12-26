CREATE FUNCTION history_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%: записи нельзя изменять или удалять', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "stock_movements"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
--> statement-breakpoint
CREATE TRIGGER stock_receipts_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "stock_receipts"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
--> statement-breakpoint
CREATE TRIGGER stock_receipt_items_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "stock_receipt_items"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
--> statement-breakpoint
CREATE TRIGGER price_history_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "price_history"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
--> statement-breakpoint
CREATE TRIGGER client_assignments_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "client_assignments"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
