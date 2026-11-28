ALTER TABLE "companies" ADD COLUMN "name_options" jsonb;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "business_activity" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "whatsapp_verified_number" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "whatsapp_verified_at" timestamp;