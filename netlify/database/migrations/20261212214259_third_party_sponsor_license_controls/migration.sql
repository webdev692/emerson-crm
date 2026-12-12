CREATE TABLE IF NOT EXISTS "crm_license_download_tokens" (
	"hash" text PRIMARY KEY,
	"license_event_id" uuid NOT NULL UNIQUE,
	"entitlement_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"maximum" integer DEFAULT 3 NOT NULL,
	CONSTRAINT "crm_license_download_bounds" CHECK ("used" >= 0 AND "used" <= "maximum" AND "maximum" BETWEEN 1 AND 3)
);
--> statement-breakpoint
ALTER TABLE "crm_license_download_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_product_license_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"entitlement_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"previous_license_id" uuid,
	"decision" text NOT NULL,
	"terms_version" text NOT NULL,
	"evidence" text NOT NULL,
	"valid_from" timestamp with time zone,
	"valid_until" timestamp with time zone,
	"actor_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_license_finite_approved_term" CHECK (("decision" = 'approved' AND "valid_from" IS NOT NULL AND "valid_until" IS NOT NULL AND "valid_until" > "valid_from") OR ("decision" = 'revoked' AND "valid_from" IS NULL AND "valid_until" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "crm_product_license_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_sponsor_fulfillment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"task_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"canonical_offer_id" text NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"state" text NOT NULL,
	"payload" jsonb NOT NULL,
	"actor_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_sponsor_fulfillment_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_third_party_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"economic_key" text NOT NULL UNIQUE,
	"semantic_hash" text NOT NULL,
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"payload" jsonb NOT NULL,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_third_party_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "crm_sponsor_task_revision_unique" ON "crm_sponsor_fulfillment_events" ("task_id","revision");--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_license_download_tokens_NevrEpFNENoO_fkey' AND conrelid = 'public.crm_license_download_tokens'::regclass) THEN ALTER TABLE "crm_license_download_tokens" ADD CONSTRAINT "crm_license_download_tokens_NevrEpFNENoO_fkey" FOREIGN KEY ("license_event_id") REFERENCES "crm_product_license_events"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_license_download_tokens_3FZagIFTd512_fkey' AND conrelid = 'public.crm_license_download_tokens'::regclass) THEN ALTER TABLE "crm_license_download_tokens" ADD CONSTRAINT "crm_license_download_tokens_3FZagIFTd512_fkey" FOREIGN KEY ("entitlement_id") REFERENCES "crm_product_entitlements"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_license_events_GWJbvYW7m7UW_fkey' AND conrelid = 'public.crm_product_license_events'::regclass) THEN ALTER TABLE "crm_product_license_events" ADD CONSTRAINT "crm_product_license_events_GWJbvYW7m7UW_fkey" FOREIGN KEY ("entitlement_id") REFERENCES "crm_product_entitlements"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_license_events_4jgh4HgWIzAo_fkey' AND conrelid = 'public.crm_product_license_events'::regclass) THEN ALTER TABLE "crm_product_license_events" ADD CONSTRAINT "crm_product_license_events_4jgh4HgWIzAo_fkey" FOREIGN KEY ("version_id") REFERENCES "crm_product_versions"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_license_events_FK8Q4Ibnxb7J_fkey' AND conrelid = 'public.crm_product_license_events'::regclass) THEN ALTER TABLE "crm_product_license_events" ADD CONSTRAINT "crm_product_license_events_FK8Q4Ibnxb7J_fkey" FOREIGN KEY ("previous_license_id") REFERENCES "crm_product_license_events"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_license_events_actor_id_crm_members_id_fkey' AND conrelid = 'public.crm_product_license_events'::regclass) THEN ALTER TABLE "crm_product_license_events" ADD CONSTRAINT "crm_product_license_events_actor_id_crm_members_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "crm_members"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_sponsor_fulfillment_events_bwtcShHQejH3_fkey' AND conrelid = 'public.crm_sponsor_fulfillment_events'::regclass) THEN ALTER TABLE "crm_sponsor_fulfillment_events" ADD CONSTRAINT "crm_sponsor_fulfillment_events_bwtcShHQejH3_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_commercial_leads"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_sponsor_fulfillment_events_uVDKwk3cJak6_fkey' AND conrelid = 'public.crm_sponsor_fulfillment_events'::regclass) THEN ALTER TABLE "crm_sponsor_fulfillment_events" ADD CONSTRAINT "crm_sponsor_fulfillment_events_uVDKwk3cJak6_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "crm_records"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_sponsor_fulfillment_events_actor_id_crm_members_id_fkey' AND conrelid = 'public.crm_sponsor_fulfillment_events'::regclass) THEN ALTER TABLE "crm_sponsor_fulfillment_events" ADD CONSTRAINT "crm_sponsor_fulfillment_events_actor_id_crm_members_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "crm_members"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_third_party_entries_actor_id_crm_members_id_fkey' AND conrelid = 'public.crm_third_party_entries'::regclass) THEN ALTER TABLE "crm_third_party_entries" ADD CONSTRAINT "crm_third_party_entries_actor_id_crm_members_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "crm_members"("id"); END IF; END $$;
--> statement-breakpoint
REVOKE ALL ON TABLE crm_third_party_entries,crm_sponsor_fulfillment_events,crm_product_license_events,crm_license_download_tokens FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_reconciliation_preserve_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Reconciliation, sponsor and license evidence are append-only'; END; $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_third_party_entries_immutable' AND tgrelid='public.crm_third_party_entries'::regclass) THEN CREATE TRIGGER crm_third_party_entries_immutable BEFORE UPDATE OR DELETE ON crm_third_party_entries FOR EACH ROW EXECUTE FUNCTION crm_reconciliation_preserve_evidence(); END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_sponsor_fulfillment_events_immutable' AND tgrelid='public.crm_sponsor_fulfillment_events'::regclass) THEN CREATE TRIGGER crm_sponsor_fulfillment_events_immutable BEFORE UPDATE OR DELETE ON crm_sponsor_fulfillment_events FOR EACH ROW EXECUTE FUNCTION crm_reconciliation_preserve_evidence(); END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_product_license_events_immutable' AND tgrelid='public.crm_product_license_events'::regclass) THEN CREATE TRIGGER crm_product_license_events_immutable BEFORE UPDATE OR DELETE ON crm_product_license_events FOR EACH ROW EXECUTE FUNCTION crm_reconciliation_preserve_evidence(); END IF; END $$;
