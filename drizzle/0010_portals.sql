CREATE TABLE "portal_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"ciphertext" text NOT NULL,
	"iv" text NOT NULL,
	"tag" text NOT NULL,
	"key_version" integer NOT NULL,
	"label" text NOT NULL,
	"status" "key_status" DEFAULT 'unverified' NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_connections_kind" CHECK ("portal_connections"."kind" in ('itch')),
	CONSTRAINT "portal_connections_label_len" CHECK (char_length("portal_connections"."label") <= 200)
);
--> statement-breakpoint
CREATE TABLE "portal_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"portal" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"target" text NOT NULL,
	"build_id" uuid,
	"version" integer NOT NULL,
	"bytes" integer DEFAULT 0 NOT NULL,
	"log" text DEFAULT '' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "portal_releases_portal" CHECK ("portal_releases"."portal" in ('itch', 'poki', 'crazygames', 'discord', 'telegram', 'youtube')),
	CONSTRAINT "portal_releases_status" CHECK ("portal_releases"."status" in ('uploading', 'uploaded', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "portal_settings" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portal_connections" ADD CONSTRAINT "portal_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_releases" ADD CONSTRAINT "portal_releases_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_releases" ADD CONSTRAINT "portal_releases_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_releases" ADD CONSTRAINT "portal_releases_build_id_game_builds_id_fk" FOREIGN KEY ("build_id") REFERENCES "public"."game_builds"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_settings" ADD CONSTRAINT "portal_settings_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "portal_connections_user_kind_uq" ON "portal_connections" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "portal_releases_game_created_idx" ON "portal_releases" USING btree ("game_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "portal_releases_one_active_uq" ON "portal_releases" USING btree ("game_id","portal") WHERE "portal_releases"."status" = 'uploading';