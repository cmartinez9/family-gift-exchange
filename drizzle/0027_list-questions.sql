CREATE TYPE "public"."answer_state" AS ENUM('none', 'translating', 'ready');--> statement-breakpoint
CREATE TABLE "list_questions" (
	"family_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"asker_sealed" "bytea" NOT NULL,
	"text_en" text NOT NULL,
	"text_es" text NOT NULL,
	"answer_en" text,
	"answer_es" text,
	"answer_pending" "bytea",
	"answer_state" "answer_state" DEFAULT 'none' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	CONSTRAINT "list_questions_family_id_id_pk" PRIMARY KEY("family_id","id"),
	CONSTRAINT "list_questions_answer_pair" CHECK (("list_questions"."answer_en" is null) = ("list_questions"."answer_es" is null)),
	CONSTRAINT "list_questions_pending_state" CHECK (("list_questions"."answer_pending" is null) = ("list_questions"."answer_state" <> 'translating'))
);
--> statement-breakpoint
ALTER TABLE "list_questions" ADD CONSTRAINT "list_questions_family_id_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_questions" ADD CONSTRAINT "list_questions_owner_fk" FOREIGN KEY ("family_id","owner_id") REFERENCES "public"."people"("family_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "list_questions_owner_idx" ON "list_questions" USING btree ("family_id","owner_id","created_at");--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "deliver_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE public.list_questions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.list_questions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY family_scope ON public.list_questions
  USING (family_id = nullif(current_setting('app.family_id', true), '')::uuid)
  WITH CHECK (family_id = nullif(current_setting('app.family_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.list_questions TO fge_app;
--> statement-breakpoint
-- Closing the season clears every list question in the family, in the same transaction as the close.
GRANT SELECT (family_id), DELETE ON public.list_questions TO fge_draw;
--> statement-breakpoint
GRANT fge_notify_scheduler TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
--> statement-breakpoint
GRANT USAGE, CREATE ON SCHEMA public TO fge_notify_scheduler;
--> statement-breakpoint
GRANT SELECT (family_id, answer_state) ON public.list_questions TO fge_notify_scheduler;
--> statement-breakpoint
CREATE POLICY answer_retry_queue ON public.list_questions
  FOR SELECT TO fge_notify_scheduler USING (answer_state = 'translating');
--> statement-breakpoint
-- Families with an answer still waiting to be translated, for the daily job's retry.
CREATE FUNCTION public.fge_question_work()
RETURNS TABLE (family_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT DISTINCT list_questions.family_id
    FROM public.list_questions
    WHERE nullif(current_setting('app.family_id', true), '') IS NULL
      AND list_questions.answer_state = 'translating'
  ORDER BY 1;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fge_question_work() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.fge_question_work() TO fge_app;
--> statement-breakpoint
ALTER FUNCTION public.fge_question_work() OWNER TO fge_notify_scheduler;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM fge_notify_scheduler;
