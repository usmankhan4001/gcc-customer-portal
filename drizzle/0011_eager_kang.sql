ALTER TABLE "shareable_links" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "shareable_links" ADD COLUMN "pack_document_ids" jsonb;