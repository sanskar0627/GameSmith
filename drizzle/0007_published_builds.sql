ALTER TYPE "public"."game_visibility" ADD VALUE 'public';--> statement-breakpoint
CREATE TABLE "game_builds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content_key" text NOT NULL,
	"files" jsonb NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_builds_version_nonneg" CHECK ("game_builds"."version" >= 0)
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "published_build_id" uuid;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game_builds" ADD CONSTRAINT "game_builds_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_builds_game_created_idx" ON "game_builds" USING btree ("game_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "game_builds_content_key_uq" ON "game_builds" USING btree ("content_key");--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_published_build_id_game_builds_id_fk" FOREIGN KEY ("published_build_id") REFERENCES "public"."game_builds"("id") ON DELETE set null ON UPDATE no action;