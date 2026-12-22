ALTER TABLE "rooms" ADD COLUMN "questions_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "show_join_code" boolean DEFAULT true NOT NULL;