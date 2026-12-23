CREATE TABLE "chats" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"messages" json NOT NULL,
	"pending_confirmation" text
);
--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;