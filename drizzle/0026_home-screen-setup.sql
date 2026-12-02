ALTER TABLE "sessions" ADD COLUMN "standalone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "home_screen_added_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "setup_closed_at" timestamp with time zone;
