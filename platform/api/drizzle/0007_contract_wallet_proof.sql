ALTER TYPE "public"."wallet_proof_type" ADD VALUE 'contract_auth';--> statement-breakpoint
ALTER TABLE "customer_wallet_challenges" ADD COLUMN "kind" varchar(16) DEFAULT 'classic' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_wallet_challenges" ADD COLUMN "expiry_ledger" integer;