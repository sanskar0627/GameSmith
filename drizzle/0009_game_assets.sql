CREATE TYPE "public"."asset_kind" AS ENUM('model', 'texture', 'skybox', 'icon', 'sfx', 'music');--> statement-breakpoint
CREATE TYPE "public"."asset_source" AS ENUM('generated', 'uploaded');--> statement-breakpoint
CREATE TYPE "public"."asset_status" AS ENUM('queued', 'generating', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TABLE "game_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"run_id" uuid,
	"kind" "asset_kind" NOT NULL,
	"source" "asset_source" DEFAULT 'generated' NOT NULL,
	"status" "asset_status" DEFAULT 'queued' NOT NULL,
	"name" text NOT NULL,
	"prompt" text DEFAULT '' NOT NULL,
	"style" text DEFAULT '' NOT NULL,
	"model" text,
	"path" text,
	"extra_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_type" text,
	"bytes" integer,
	"paid_with" "billing_mode",
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	"sparks_charged" integer DEFAULT 0 NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_assets_nonneg" CHECK ("game_assets"."cost_micro_usd" >= 0 and "game_assets"."sparks_charged" >= 0),
	CONSTRAINT "game_assets_name_len" CHECK (char_length("game_assets"."name") between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "run_usage" DROP CONSTRAINT "run_usage_nonneg";--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "units" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "unit" text;--> statement-breakpoint
ALTER TABLE "game_assets" ADD CONSTRAINT "game_assets_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_assets" ADD CONSTRAINT "game_assets_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_assets" ADD CONSTRAINT "game_assets_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_assets_game_created_idx" ON "game_assets" USING btree ("game_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "run_usage" ADD CONSTRAINT "run_usage_nonneg" CHECK ("run_usage"."input_tokens" >= 0 and "run_usage"."output_tokens" >= 0 and "run_usage"."cache_read_tokens" >= 0 and "run_usage"."cache_write_tokens" >= 0 and "run_usage"."reasoning_tokens" >= 0 and "run_usage"."cost_micro_usd" >= 0 and "run_usage"."sparks_charged" >= 0 and "run_usage"."units" >= 0);