CREATE TABLE IF NOT EXISTS "crm_third_party_imports" (
	"idempotency_key" uuid PRIMARY KEY,
	"payload_hash" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_third_party_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_third_party_imports_5bikrXLvDlq6_fkey' AND conrelid = 'public.crm_third_party_imports'::regclass) THEN ALTER TABLE "crm_third_party_imports" ADD CONSTRAINT "crm_third_party_imports_5bikrXLvDlq6_fkey" FOREIGN KEY ("entry_id") REFERENCES "crm_third_party_entries"("id"); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_third_party_imports_actor_id_crm_members_id_fkey' AND conrelid = 'public.crm_third_party_imports'::regclass) THEN ALTER TABLE "crm_third_party_imports" ADD CONSTRAINT "crm_third_party_imports_actor_id_crm_members_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "crm_members"("id"); END IF; END $$;
--> statement-breakpoint
REVOKE ALL ON TABLE crm_third_party_imports FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='crm_third_party_imports_immutable' AND tgrelid='public.crm_third_party_imports'::regclass) THEN CREATE TRIGGER crm_third_party_imports_immutable BEFORE UPDATE OR DELETE ON crm_third_party_imports FOR EACH ROW EXECUTE FUNCTION crm_reconciliation_preserve_evidence(); END IF; END $$;
