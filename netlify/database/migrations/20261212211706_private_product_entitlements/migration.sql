CREATE TABLE IF NOT EXISTS "crm_product_download_tokens" (
	"hash" text PRIMARY KEY,
	"entitlement_id" uuid NOT NULL UNIQUE,
	"expires_at" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"maximum" integer DEFAULT 3 NOT NULL,
	CONSTRAINT "crm_product_download_bounds" CHECK ("used" >= 0 AND "used" <= "maximum" AND "maximum" BETWEEN 1 AND 3)
);
--> statement-breakpoint
ALTER TABLE "crm_product_download_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_product_entitlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"customer_hash" text NOT NULL,
	"scope" text DEFAULT 'parent-package-only' NOT NULL,
	"included_asset_offer_ids" jsonb DEFAULT '[]' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_product_entitlement_parent_scope" CHECK ("scope" = 'parent-package-only')
);
--> statement-breakpoint
ALTER TABLE "crm_product_entitlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_product_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid,
	"version_id" uuid,
	"provider_event_id" text UNIQUE,
	"economic_key" text UNIQUE,
	"payload_hash" text NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" integer DEFAULT 0 NOT NULL,
	"details" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_product_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_product_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"version_id" uuid NOT NULL,
	"customer_hash" text NOT NULL,
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"mode" text DEFAULT 'stripe-test' NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"offer_snapshot" jsonb NOT NULL,
	"claim_hash" text NOT NULL UNIQUE,
	"claim_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_product_order_test_only" CHECK ("mode" = 'stripe-test'),
	CONSTRAINT "crm_product_order_positive" CHECK ("amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "crm_product_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_product_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"version_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"decision" text NOT NULL,
	"evidence" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_product_releases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_product_sessions" (
	"id" text PRIMARY KEY,
	"order_id" uuid NOT NULL UNIQUE,
	"account_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_product_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_product_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" text NOT NULL,
	"version" text NOT NULL,
	"title" text NOT NULL,
	"owner_brand" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"storage_scope" text NOT NULL,
	"registered_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_product_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "crm_product_entitlement_unique" ON "crm_product_entitlements" ("order_id","version_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "crm_product_release_revision_unique" ON "crm_product_releases" ("version_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "crm_product_version_unique" ON "crm_product_versions" ("product_id","version");--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_download_tokens_3J35fAo3e1mO_fkey' AND conrelid = 'public.crm_product_download_tokens'::regclass) THEN ALTER TABLE "crm_product_download_tokens" ADD CONSTRAINT "crm_product_download_tokens_3J35fAo3e1mO_fkey" FOREIGN KEY ("entitlement_id") REFERENCES "crm_product_entitlements"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_entitlements_order_id_crm_product_orders_id_fkey' AND conrelid = 'public.crm_product_entitlements'::regclass) THEN ALTER TABLE "crm_product_entitlements" ADD CONSTRAINT "crm_product_entitlements_order_id_crm_product_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "crm_product_orders"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_entitlements_geq4C4smHy3T_fkey' AND conrelid = 'public.crm_product_entitlements'::regclass) THEN ALTER TABLE "crm_product_entitlements" ADD CONSTRAINT "crm_product_entitlements_geq4C4smHy3T_fkey" FOREIGN KEY ("version_id") REFERENCES "crm_product_versions"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_events_order_id_crm_product_orders_id_fkey' AND conrelid = 'public.crm_product_events'::regclass) THEN ALTER TABLE "crm_product_events" ADD CONSTRAINT "crm_product_events_order_id_crm_product_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "crm_product_orders"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_events_version_id_crm_product_versions_id_fkey' AND conrelid = 'public.crm_product_events'::regclass) THEN ALTER TABLE "crm_product_events" ADD CONSTRAINT "crm_product_events_version_id_crm_product_versions_id_fkey" FOREIGN KEY ("version_id") REFERENCES "crm_product_versions"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_orders_version_id_crm_product_versions_id_fkey' AND conrelid = 'public.crm_product_orders'::regclass) THEN ALTER TABLE "crm_product_orders" ADD CONSTRAINT "crm_product_orders_version_id_crm_product_versions_id_fkey" FOREIGN KEY ("version_id") REFERENCES "crm_product_versions"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_releases_version_id_crm_product_versions_id_fkey' AND conrelid = 'public.crm_product_releases'::regclass) THEN ALTER TABLE "crm_product_releases" ADD CONSTRAINT "crm_product_releases_version_id_crm_product_versions_id_fkey" FOREIGN KEY ("version_id") REFERENCES "crm_product_versions"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_releases_actor_id_crm_members_id_fkey' AND conrelid = 'public.crm_product_releases'::regclass) THEN ALTER TABLE "crm_product_releases" ADD CONSTRAINT "crm_product_releases_actor_id_crm_members_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "crm_members"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_sessions_order_id_crm_product_orders_id_fkey' AND conrelid = 'public.crm_product_sessions'::regclass) THEN ALTER TABLE "crm_product_sessions" ADD CONSTRAINT "crm_product_sessions_order_id_crm_product_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "crm_product_orders"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_product_versions_registered_by_crm_members_id_fkey' AND conrelid = 'public.crm_product_versions'::regclass) THEN ALTER TABLE "crm_product_versions" ADD CONSTRAINT "crm_product_versions_registered_by_crm_members_id_fkey" FOREIGN KEY ("registered_by") REFERENCES "crm_members"("id"); END IF; END $$;
--> statement-breakpoint
REVOKE ALL ON TABLE crm_product_versions, crm_product_releases, crm_product_orders, crm_product_sessions, crm_product_events, crm_product_entitlements, crm_product_download_tokens FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION crm_product_preserve_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Product versions, releases, orders, grants and payment evidence are append-only'; END; $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_product_versions_immutable' AND tgrelid='public.crm_product_versions'::regclass) THEN CREATE TRIGGER crm_product_versions_immutable BEFORE UPDATE OR DELETE ON crm_product_versions FOR EACH ROW EXECUTE FUNCTION crm_product_preserve_evidence(); END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_product_releases_immutable' AND tgrelid='public.crm_product_releases'::regclass) THEN CREATE TRIGGER crm_product_releases_immutable BEFORE UPDATE OR DELETE ON crm_product_releases FOR EACH ROW EXECUTE FUNCTION crm_product_preserve_evidence(); END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_product_orders_immutable' AND tgrelid='public.crm_product_orders'::regclass) THEN CREATE TRIGGER crm_product_orders_immutable BEFORE UPDATE OR DELETE ON crm_product_orders FOR EACH ROW EXECUTE FUNCTION crm_product_preserve_evidence(); END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_product_sessions_immutable' AND tgrelid='public.crm_product_sessions'::regclass) THEN CREATE TRIGGER crm_product_sessions_immutable BEFORE UPDATE OR DELETE ON crm_product_sessions FOR EACH ROW EXECUTE FUNCTION crm_product_preserve_evidence(); END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_product_events_immutable' AND tgrelid='public.crm_product_events'::regclass) THEN CREATE TRIGGER crm_product_events_immutable BEFORE UPDATE OR DELETE ON crm_product_events FOR EACH ROW EXECUTE FUNCTION crm_product_preserve_evidence(); END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_product_entitlements_immutable' AND tgrelid='public.crm_product_entitlements'::regclass) THEN CREATE TRIGGER crm_product_entitlements_immutable BEFORE UPDATE OR DELETE ON crm_product_entitlements FOR EACH ROW EXECUTE FUNCTION crm_product_preserve_evidence(); END IF; END $$;
