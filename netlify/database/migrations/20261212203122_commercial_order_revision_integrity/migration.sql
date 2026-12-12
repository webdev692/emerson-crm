CREATE UNIQUE INDEX IF NOT EXISTS "crm_commercial_order_approved_revision_unique" ON "crm_commercial_orders" ("proposal_id","proposal_revision");
