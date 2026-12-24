CREATE TYPE "public"."native_build_status" AS ENUM('queued', 'building', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."store" AS ENUM('google_play', 'app_store');--> statement-breakpoint
CREATE TYPE "public"."store_release_status" AS ENUM('uploading', 'uploaded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."store_stage" AS ENUM('none', 'in_review', 'live');--> statement-breakpoint
CREATE TABLE "app_projects" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"app_name" text NOT NULL,
	"package_id" text NOT NULL,
	"ios_bundle_id" text,
	"version_name" text DEFAULT '1.0.0' NOT NULL,
	"version_code" integer DEFAULT 1 NOT NULL,
	"last_built_code" integer DEFAULT 0 NOT NULL,
	"brand_color" text DEFAULT '#1a1a2e' NOT NULL,
	"listing" jsonb NOT NULL,
	"content_rating" jsonb NOT NULL,
	"privacy" jsonb NOT NULL,
	"data_safety" jsonb NOT NULL,
	"privacy_slug" text NOT NULL,
	"completed_steps" text[] DEFAULT '{}'::text[] NOT NULL,
	"icon_key" text,
	"icon_source" text,
	"splash_key" text,
	"screenshots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mobile_playtest" jsonb,
	"activity" jsonb,
	"keystore_ciphertext" text,
	"keystore_iv" text,
	"keystore_tag" text,
	"keystore_key_version" integer,
	"keystore_sha256" text,
	"keystore_backed_up_at" timestamp with time zone,
	"play_stage" "store_stage" DEFAULT 'none' NOT NULL,
	"app_store_stage" "store_stage" DEFAULT 'none' NOT NULL,
	"play_first_upload_done" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_projects_version_code" CHECK ("app_projects"."version_code" between 1 and 2100000000),
	CONSTRAINT "app_projects_package_id" CHECK ("app_projects"."package_id" ~ '^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$')
);
--> statement-breakpoint
CREATE TABLE "native_builds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"platform" text DEFAULT 'android' NOT NULL,
	"status" "native_build_status" DEFAULT 'queued' NOT NULL,
	"game_build_id" uuid,
	"game_version" integer NOT NULL,
	"version_name" text NOT NULL,
	"version_code" integer NOT NULL,
	"package_id" text NOT NULL,
	"phase" text,
	"log" text DEFAULT '' NOT NULL,
	"error" text,
	"aab_key" text,
	"apk_key" text,
	"aab_bytes" integer,
	"apk_bytes" integer,
	"report" jsonb,
	"install_token" text,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "store_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"store" "store" NOT NULL,
	"ciphertext" text NOT NULL,
	"iv" text NOT NULL,
	"tag" text NOT NULL,
	"key_version" integer NOT NULL,
	"label" text NOT NULL,
	"status" "key_status" DEFAULT 'unverified' NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"native_build_id" uuid,
	"store" "store" NOT NULL,
	"track" text NOT NULL,
	"version_code" integer NOT NULL,
	"status" "store_release_status" DEFAULT 'uploading' NOT NULL,
	"release_status" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "targets" text[] DEFAULT '{web}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "orientation" text DEFAULT 'landscape' NOT NULL;--> statement-breakpoint
ALTER TABLE "app_projects" ADD CONSTRAINT "app_projects_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_projects" ADD CONSTRAINT "app_projects_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "native_builds" ADD CONSTRAINT "native_builds_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "native_builds" ADD CONSTRAINT "native_builds_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "native_builds" ADD CONSTRAINT "native_builds_game_build_id_game_builds_id_fk" FOREIGN KEY ("game_build_id") REFERENCES "public"."game_builds"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_connections" ADD CONSTRAINT "store_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_releases" ADD CONSTRAINT "store_releases_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_releases" ADD CONSTRAINT "store_releases_native_build_id_native_builds_id_fk" FOREIGN KEY ("native_build_id") REFERENCES "public"."native_builds"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_projects_owner_package_uq" ON "app_projects" USING btree ("owner_id","package_id");--> statement-breakpoint
CREATE UNIQUE INDEX "app_projects_privacy_slug_uq" ON "app_projects" USING btree ("privacy_slug");--> statement-breakpoint
CREATE INDEX "native_builds_game_created_idx" ON "native_builds" USING btree ("game_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "native_builds_install_token_uq" ON "native_builds" USING btree ("install_token");--> statement-breakpoint
CREATE UNIQUE INDEX "native_builds_one_active_uq" ON "native_builds" USING btree ("game_id") WHERE "native_builds"."status" in ('queued', 'building');--> statement-breakpoint
CREATE UNIQUE INDEX "store_connections_user_store_uq" ON "store_connections" USING btree ("user_id","store");--> statement-breakpoint
CREATE INDEX "store_releases_game_created_idx" ON "store_releases" USING btree ("game_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_orientation" CHECK ("games"."orientation" in ('landscape', 'portrait', 'both'));--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_targets" CHECK (cardinality("games"."targets") between 1 and 3 and "games"."targets" <@ array['web','android','ios']::text[]);