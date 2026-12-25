ALTER TABLE "users" ADD COLUMN "welcomed_at" timestamp with time zone;--> statement-breakpoint
UPDATE "users" SET "welcomed_at" = "created_at" WHERE EXISTS (SELECT 1 FROM "games" WHERE "games"."owner_id" = "users"."id");
