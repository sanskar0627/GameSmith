CREATE TABLE "custom_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"provider" "provider" DEFAULT 'openrouter' NOT NULL,
	"api_id" text NOT NULL,
	"label" text NOT NULL,
	"context_window" integer NOT NULL,
	"max_output" integer NOT NULL,
	"vision" boolean DEFAULT false NOT NULL,
	"pricing" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_models_api_id_length" CHECK (char_length("custom_models"."api_id") between 3 and 200)
);
--> statement-breakpoint
CREATE TABLE "run_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid,
	"user_id" text NOT NULL,
	"game_id" uuid,
	"provider" "provider" NOT NULL,
	"model_id" text NOT NULL,
	"paid_with" "billing_mode" NOT NULL,
	"outcome" "run_status" NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"reasoning_tokens" integer DEFAULT 0 NOT NULL,
	"steps" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	"reported_cost_micro_usd" integer,
	"sparks_charged" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_usage_nonneg" CHECK ("run_usage"."input_tokens" >= 0 and "run_usage"."output_tokens" >= 0 and "run_usage"."cache_read_tokens" >= 0 and "run_usage"."cache_write_tokens" >= 0 and "run_usage"."reasoning_tokens" >= 0 and "run_usage"."cost_micro_usd" >= 0 and "run_usage"."sparks_charged" >= 0)
);
--> statement-breakpoint
ALTER TABLE "custom_models" ADD CONSTRAINT "custom_models_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_usage" ADD CONSTRAINT "run_usage_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_usage" ADD CONSTRAINT "run_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_usage" ADD CONSTRAINT "run_usage_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "custom_models_user_provider_api_uq" ON "custom_models" USING btree ("user_id","provider","api_id");--> statement-breakpoint
CREATE UNIQUE INDEX "run_usage_run_model_uq" ON "run_usage" USING btree ("run_id","model_id");--> statement-breakpoint
CREATE INDEX "run_usage_user_created_idx" ON "run_usage" USING btree ("user_id","created_at");