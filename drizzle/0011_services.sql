CREATE TABLE "game_services" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"public_key" text NOT NULL,
	"config" jsonb DEFAULT '{"boards":[],"achievements":[]}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_services_public_key_unique" UNIQUE("public_key")
);
--> statement-breakpoint
CREATE TABLE "play_achievements" (
	"player_id" uuid NOT NULL,
	"achievement_id" text NOT NULL,
	"game_id" uuid NOT NULL,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "play_achievements_player_id_achievement_id_pk" PRIMARY KEY("player_id","achievement_id")
);
--> statement-breakpoint
CREATE TABLE "play_batches" (
	"game_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "play_batches_game_id_id_pk" PRIMARY KEY("game_id","id")
);
--> statement-breakpoint
CREATE TABLE "play_best" (
	"game_id" uuid NOT NULL,
	"board" text NOT NULL,
	"period" text NOT NULL,
	"player_id" uuid NOT NULL,
	"score" double precision NOT NULL,
	"rank_key" double precision NOT NULL,
	"achieved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "play_best_game_id_board_period_player_id_pk" PRIMARY KEY("game_id","board","period","player_id")
);
--> statement-breakpoint
CREATE TABLE "play_daily" (
	"game_id" uuid NOT NULL,
	"day" date NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"ended_sessions" integer DEFAULT 0 NOT NULL,
	"session_ms" bigint DEFAULT 0 NOT NULL,
	"new_players" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "play_daily_game_id_day_pk" PRIMARY KEY("game_id","day")
);
--> statement-breakpoint
CREATE TABLE "play_event_daily" (
	"game_id" uuid NOT NULL,
	"day" date NOT NULL,
	"name" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"value_sum" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "play_event_daily_game_id_day_name_pk" PRIMARY KEY("game_id","day","name")
);
--> statement-breakpoint
CREATE TABLE "play_level_daily" (
	"game_id" uuid NOT NULL,
	"day" date NOT NULL,
	"level" text NOT NULL,
	"starts" integer DEFAULT 0 NOT NULL,
	"completes" integer DEFAULT 0 NOT NULL,
	"fails" integer DEFAULT 0 NOT NULL,
	"quits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "play_level_daily_game_id_day_level_pk" PRIMARY KEY("game_id","day","level")
);
--> statement-breakpoint
CREATE TABLE "play_player_days" (
	"game_id" uuid NOT NULL,
	"day" date NOT NULL,
	"player_id" uuid NOT NULL,
	CONSTRAINT "play_player_days_game_id_day_player_id_pk" PRIMARY KEY("game_id","day","player_id")
);
--> statement-breakpoint
CREATE TABLE "play_players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"device_hash" text NOT NULL,
	"display_name" text,
	"first_day" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "play_players_name_len" CHECK ("play_players"."display_name" is null or char_length("play_players"."display_name") between 2 and 20)
);
--> statement-breakpoint
CREATE TABLE "play_saves" (
	"player_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"game_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"bytes" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "play_saves_player_id_slot_pk" PRIMARY KEY("player_id","slot")
);
--> statement-breakpoint
CREATE TABLE "play_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"board" text NOT NULL,
	"player_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"score" double precision NOT NULL,
	"nonce" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "play_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"platform" text DEFAULT 'web' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"level" text,
	"level_open" boolean DEFAULT false NOT NULL,
	CONSTRAINT "play_sessions_platform" CHECK ("play_sessions"."platform" in ('web', 'android', 'ios'))
);
--> statement-breakpoint
ALTER TABLE "game_services" ADD CONSTRAINT "game_services_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_achievements" ADD CONSTRAINT "play_achievements_player_id_play_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."play_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_achievements" ADD CONSTRAINT "play_achievements_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_batches" ADD CONSTRAINT "play_batches_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_best" ADD CONSTRAINT "play_best_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_best" ADD CONSTRAINT "play_best_player_id_play_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."play_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_daily" ADD CONSTRAINT "play_daily_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_event_daily" ADD CONSTRAINT "play_event_daily_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_level_daily" ADD CONSTRAINT "play_level_daily_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_player_days" ADD CONSTRAINT "play_player_days_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_player_days" ADD CONSTRAINT "play_player_days_player_id_play_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."play_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_players" ADD CONSTRAINT "play_players_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_saves" ADD CONSTRAINT "play_saves_player_id_play_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."play_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_saves" ADD CONSTRAINT "play_saves_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_scores" ADD CONSTRAINT "play_scores_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_scores" ADD CONSTRAINT "play_scores_player_id_play_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."play_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_scores" ADD CONSTRAINT "play_scores_session_id_play_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."play_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_sessions" ADD CONSTRAINT "play_sessions_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_sessions" ADD CONSTRAINT "play_sessions_player_id_play_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."play_players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "play_achievements_game_idx" ON "play_achievements" USING btree ("game_id","achievement_id");--> statement-breakpoint
CREATE INDEX "play_batches_created_idx" ON "play_batches" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "play_best_rank_idx" ON "play_best" USING btree ("game_id","board","period","rank_key" DESC NULLS FIRST,"achieved_at");--> statement-breakpoint
CREATE INDEX "play_best_player_idx" ON "play_best" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "play_player_days_player_idx" ON "play_player_days" USING btree ("player_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "play_players_game_device_uq" ON "play_players" USING btree ("game_id","device_hash");--> statement-breakpoint
CREATE INDEX "play_players_game_first_day_idx" ON "play_players" USING btree ("game_id","first_day");--> statement-breakpoint
CREATE INDEX "play_saves_game_idx" ON "play_saves" USING btree ("game_id");--> statement-breakpoint
CREATE UNIQUE INDEX "play_scores_game_nonce_uq" ON "play_scores" USING btree ("game_id","nonce");--> statement-breakpoint
CREATE INDEX "play_scores_session_idx" ON "play_scores" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "play_scores_player_idx" ON "play_scores" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "play_sessions_game_started_idx" ON "play_sessions" USING btree ("game_id","started_at");--> statement-breakpoint
CREATE INDEX "play_sessions_player_idx" ON "play_sessions" USING btree ("player_id");