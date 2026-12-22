CREATE TABLE "word_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"answer_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	CONSTRAINT "word_entries_answer_id_position_unique" UNIQUE("answer_id","position")
);
--> statement-breakpoint
ALTER TABLE "answers" ADD COLUMN "selections" jsonb;--> statement-breakpoint
ALTER TABLE "word_entries" ADD CONSTRAINT "word_entries_answer_id_answers_id_fk" FOREIGN KEY ("answer_id") REFERENCES "public"."answers"("id") ON DELETE cascade ON UPDATE no action;