ALTER TABLE "game_services" ADD COLUMN "usage" jsonb;--> statement-breakpoint
ALTER TABLE "game_services" ADD COLUMN "allowed_origins" text[] DEFAULT '{}'::text[] NOT NULL;