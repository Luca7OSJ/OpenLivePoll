ALTER TABLE "questions" ADD COLUMN "slide_index" integer;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "slide_states" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "spotlight_id" uuid;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "moderator_digest" text;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "started_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "rooms" SET "started_at" = "expires_at" - interval '12 hours';
