CREATE TABLE "reactions" (
	"room_id" uuid NOT NULL,
	"slide_index" integer NOT NULL,
	"participant_key" text NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "reactions_room_id_slide_index_participant_key_kind_pk" PRIMARY KEY("room_id","slide_index","participant_key","kind")
);
--> statement-breakpoint
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;