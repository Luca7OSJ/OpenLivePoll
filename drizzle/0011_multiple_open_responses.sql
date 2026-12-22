ALTER TABLE "answers" DROP CONSTRAINT "answers_room_id_slide_index_participant_key_unique";--> statement-breakpoint
ALTER TABLE "answers" ADD COLUMN "entry_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "answers" ADD CONSTRAINT "answers_participant_entry_unique" UNIQUE("room_id","slide_index","participant_key","entry_index");