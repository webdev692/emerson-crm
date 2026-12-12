CREATE TABLE IF NOT EXISTS "crm_commercial_followups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"lead_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_commercial_followups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_commercial_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"provider_event_id" text NOT NULL UNIQUE,
	"transaction_id" text NOT NULL UNIQUE,
	"kind" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"payload_hash" text NOT NULL,
	"details" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_commercial_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_commercial_lifecycle_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"lead_id" uuid,
	"actor_id" uuid,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_commercial_lifecycle_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_commercial_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"lead_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"proposal_revision" integer NOT NULL,
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"mode" text DEFAULT 'synthetic-sandbox' NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"invoice_reference" text NOT NULL UNIQUE,
	"contracting_entity_key" text NOT NULL,
	"parent_offer_id" text DEFAULT '' NOT NULL,
	"components" jsonb DEFAULT '[]' NOT NULL,
	"allocations" jsonb DEFAULT '[]' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_commercial_order_synthetic_only" CHECK ("mode" = 'synthetic-sandbox'),
	CONSTRAINT "crm_commercial_order_positive" CHECK ("amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "crm_commercial_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_commercial_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"email" text NOT NULL UNIQUE,
	"status" text DEFAULT 'pending-confirmation' NOT NULL,
	"preferences" jsonb NOT NULL,
	"privacy_version" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_commercial_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_commercial_tokens" (
	"hash" text PRIMARY KEY,
	"subscription_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "crm_commercial_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "crm_commercial_leads" ADD COLUMN IF NOT EXISTS "offer_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_commercial_leads" ADD COLUMN IF NOT EXISTS "offer_snapshot" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_commercial_leads" ADD COLUMN IF NOT EXISTS "consultation" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_commercial_leads" ADD COLUMN IF NOT EXISTS "assigned_owner_id" uuid;--> statement-breakpoint
ALTER TABLE "crm_commercial_leads" ADD COLUMN IF NOT EXISTS "opportunity_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "crm_commercial_order_proposal_unique" ON "crm_commercial_orders" ("lead_id","proposal_id","proposal_revision");--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_followups_lead_id_crm_commercial_leads_id_fkey' AND conrelid = 'public.crm_commercial_followups'::regclass) THEN ALTER TABLE "crm_commercial_followups" ADD CONSTRAINT "crm_commercial_followups_lead_id_crm_commercial_leads_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_commercial_leads"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_followups_owner_id_crm_members_id_fkey' AND conrelid = 'public.crm_commercial_followups'::regclass) THEN ALTER TABLE "crm_commercial_followups" ADD CONSTRAINT "crm_commercial_followups_owner_id_crm_members_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "crm_members"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_leads_assigned_owner_id_crm_members_id_fkey' AND conrelid = 'public.crm_commercial_leads'::regclass) THEN ALTER TABLE "crm_commercial_leads" ADD CONSTRAINT "crm_commercial_leads_assigned_owner_id_crm_members_id_fkey" FOREIGN KEY ("assigned_owner_id") REFERENCES "crm_members"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_leads_opportunity_id_crm_records_id_fkey' AND conrelid = 'public.crm_commercial_leads'::regclass) THEN ALTER TABLE "crm_commercial_leads" ADD CONSTRAINT "crm_commercial_leads_opportunity_id_crm_records_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "crm_records"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_ledger_order_id_crm_commercial_orders_id_fkey' AND conrelid = 'public.crm_commercial_ledger'::regclass) THEN ALTER TABLE "crm_commercial_ledger" ADD CONSTRAINT "crm_commercial_ledger_order_id_crm_commercial_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "crm_commercial_orders"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_lifecycle_events_215qzhF4Wcsj_fkey' AND conrelid = 'public.crm_commercial_lifecycle_events'::regclass) THEN ALTER TABLE "crm_commercial_lifecycle_events" ADD CONSTRAINT "crm_commercial_lifecycle_events_215qzhF4Wcsj_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_commercial_leads"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_lifecycle_events_actor_id_crm_members_id_fkey' AND conrelid = 'public.crm_commercial_lifecycle_events'::regclass) THEN ALTER TABLE "crm_commercial_lifecycle_events" ADD CONSTRAINT "crm_commercial_lifecycle_events_actor_id_crm_members_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "crm_members"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_orders_lead_id_crm_commercial_leads_id_fkey' AND conrelid = 'public.crm_commercial_orders'::regclass) THEN ALTER TABLE "crm_commercial_orders" ADD CONSTRAINT "crm_commercial_orders_lead_id_crm_commercial_leads_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_commercial_leads"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_orders_proposal_id_crm_records_id_fkey' AND conrelid = 'public.crm_commercial_orders'::regclass) THEN ALTER TABLE "crm_commercial_orders" ADD CONSTRAINT "crm_commercial_orders_proposal_id_crm_records_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "crm_records"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_tokens_06YKP2dL3MHH_fkey' AND conrelid = 'public.crm_commercial_tokens'::regclass) THEN ALTER TABLE "crm_commercial_tokens" ADD CONSTRAINT "crm_commercial_tokens_06YKP2dL3MHH_fkey" FOREIGN KEY ("subscription_id") REFERENCES "crm_commercial_subscriptions"("id"); END IF; END $$;
--> statement-breakpoint
REVOKE ALL ON TABLE "crm_commercial_followups", "crm_commercial_ledger", "crm_commercial_lifecycle_events", "crm_commercial_orders", "crm_commercial_subscriptions", "crm_commercial_tokens" FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_commercial_preserve_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Commercial ledger, order and lifecycle evidence is append-only'; END;
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_commercial_ledger_immutable' AND tgrelid='public.crm_commercial_ledger'::regclass) THEN
    CREATE TRIGGER crm_commercial_ledger_immutable BEFORE UPDATE OR DELETE ON crm_commercial_ledger FOR EACH ROW EXECUTE FUNCTION crm_commercial_preserve_event();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_commercial_lifecycle_immutable' AND tgrelid='public.crm_commercial_lifecycle_events'::regclass) THEN
    CREATE TRIGGER crm_commercial_lifecycle_immutable BEFORE UPDATE OR DELETE ON crm_commercial_lifecycle_events FOR EACH ROW EXECUTE FUNCTION crm_commercial_preserve_event();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_commercial_order_immutable' AND tgrelid='public.crm_commercial_orders'::regclass) THEN
    CREATE TRIGGER crm_commercial_order_immutable BEFORE UPDATE OR DELETE ON crm_commercial_orders FOR EACH ROW EXECUTE FUNCTION crm_commercial_preserve_event();
  END IF;
END $$;
