CREATE TABLE "rate_limits" (
	"key" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "rate_limits_key_starts_at_pk" PRIMARY KEY("key","starts_at")
);
--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "avoid" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "order_diet" text;