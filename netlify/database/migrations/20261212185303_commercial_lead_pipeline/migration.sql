CREATE TABLE IF NOT EXISTS "crm_commercial_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"lead_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"from_stage" text NOT NULL,
	"to_stage" text NOT NULL,
	"evidence" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_commercial_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"kind" text NOT NULL,
	"brand" text NOT NULL,
	"service" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"organization" text DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"stage" text DEFAULT 'New Prospect' NOT NULL,
	"newsletter_status" text DEFAULT 'not-requested' NOT NULL,
	"contact_permission" text NOT NULL,
	"privacy_version" text NOT NULL,
	"consent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attribution" jsonb DEFAULT '{}' NOT NULL,
	"payment_status" text DEFAULT 'unverified' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_commercial_rate_limits" (
	"key" text PRIMARY KEY,
	"window_started" timestamp with time zone NOT NULL,
	"count" integer NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_events_lead_id_crm_commercial_leads_id_fkey' AND conrelid = 'crm_commercial_events'::regclass) THEN ALTER TABLE "crm_commercial_events" ADD CONSTRAINT "crm_commercial_events_lead_id_crm_commercial_leads_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_commercial_leads"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_commercial_events_actor_id_crm_members_id_fkey' AND conrelid = 'crm_commercial_events'::regclass) THEN ALTER TABLE "crm_commercial_events" ADD CONSTRAINT "crm_commercial_events_actor_id_crm_members_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "crm_members"("id"); END IF; END $$;
--> statement-breakpoint
-- These private tables have no browser database connection or public policies.
-- The existing Netlify server database owner performs authorized operations.
ALTER TABLE crm_commercial_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_commercial_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_commercial_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_commercial_leads, crm_commercial_events, crm_commercial_rate_limits FROM PUBLIC;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_commercial_leads_created_idx ON crm_commercial_leads (created_at DESC);
