CREATE TABLE "response_votes" (
	"answer_id" uuid NOT NULL,
	"participant_key" text NOT NULL,
	"votes" integer NOT NULL,
	CONSTRAINT "response_votes_answer_id_participant_key_pk" PRIMARY KEY("answer_id","participant_key"),
	CONSTRAINT "response_votes_positive" CHECK ("response_votes"."votes" > 0)
);
--> statement-breakpoint
ALTER TABLE "response_votes" ADD CONSTRAINT "response_votes_answer_id_answers_id_fk" FOREIGN KEY ("answer_id") REFERENCES "public"."answers"("id") ON DELETE cascade ON UPDATE no action;