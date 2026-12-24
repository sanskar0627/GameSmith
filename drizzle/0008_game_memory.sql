CREATE TABLE "game_memory" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"plan" jsonb,
	"file_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" jsonb DEFAULT '{"decisions":[],"issues":[],"preferences":[]}'::jsonb NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"summarized_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_memory" ADD CONSTRAINT "game_memory_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;