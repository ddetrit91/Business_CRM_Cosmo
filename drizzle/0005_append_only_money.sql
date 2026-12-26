CREATE TRIGGER finance_transactions_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "finance_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
--> statement-breakpoint
CREATE TRIGGER bonus_transactions_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "bonus_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
--> statement-breakpoint
CREATE TRIGGER order_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "order_events"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
--> statement-breakpoint
CREATE TRIGGER cash_handovers_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "cash_handovers"
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
