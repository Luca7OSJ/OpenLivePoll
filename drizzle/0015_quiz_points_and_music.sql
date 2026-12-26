CREATE TABLE "audio_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"digest" text NOT NULL,
	"mime_type" text NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audio_files_owner_id_digest_unique" UNIQUE("owner_id","digest")
);
--> statement-breakpoint
ALTER TABLE "answers" ADD COLUMN "speed_points" integer;--> statement-breakpoint
ALTER TABLE "audio_files" ADD CONSTRAINT "audio_files_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;