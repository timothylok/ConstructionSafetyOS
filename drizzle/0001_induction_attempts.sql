CREATE TABLE "induction_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"score" integer NOT NULL,
	"passed" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "induction_completions" ADD COLUMN "signature_data" text;--> statement-breakpoint
ALTER TABLE "induction_attempts" ADD CONSTRAINT "induction_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "induction_attempts" ADD CONSTRAINT "induction_attempts_version_id_induction_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."induction_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempts_user_version" ON "induction_attempts" USING btree ("user_id","version_id");