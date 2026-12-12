CREATE TABLE IF NOT EXISTS "crm_finance_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"subject_key" text NOT NULL,
	"revision" integer NOT NULL,
	"kind" text NOT NULL,
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"payload" jsonb NOT NULL,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_finance_revision_nonnegative" CHECK ("revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE "crm_finance_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "crm_finance_subject_revision_unique" ON "crm_finance_events" ("subject_key","revision");--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_finance_events_actor_id_crm_members_id_fkey' AND conrelid='public.crm_finance_events'::regclass) THEN ALTER TABLE "crm_finance_events" ADD CONSTRAINT "crm_finance_events_actor_id_crm_members_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "crm_members"("id"); END IF; END $$;
--> statement-breakpoint
REVOKE ALL ON TABLE crm_finance_events FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_finance_events_immutable' AND tgrelid='public.crm_finance_events'::regclass) THEN CREATE TRIGGER crm_finance_events_immutable BEFORE UPDATE OR DELETE ON crm_finance_events FOR EACH ROW EXECUTE FUNCTION crm_reconciliation_preserve_evidence(); END IF; END $$;
