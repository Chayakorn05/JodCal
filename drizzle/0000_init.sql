CREATE SCHEMA "jodcal";
--> statement-breakpoint
CREATE TABLE "jodcal"."ai_quota" (
	"user_id" text NOT NULL,
	"day" text NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "ai_quota_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "jodcal"."ai_scans" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"model" text NOT NULL,
	"had_dish_hint" boolean NOT NULL,
	"ai_dish_name" text NOT NULL,
	"ai_ingredients" jsonb NOT NULL,
	"ai_kcal" double precision NOT NULL,
	"saved_at" bigint,
	"final_kcal" double precision,
	"dish_changed" boolean,
	"kept" integer,
	"amount_changed" integer,
	"removed_names" jsonb,
	"added_names" jsonb
);
--> statement-breakpoint
CREATE TABLE "jodcal"."app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jodcal"."barcode_products" (
	"code" text PRIMARY KEY NOT NULL,
	"found" boolean NOT NULL,
	"name" text,
	"brand" text,
	"kcal" double precision,
	"carb_g" double precision,
	"sugar_g" double precision,
	"protein_g" double precision,
	"fat_g" double precision,
	"serving_g" double precision,
	"package_g" double precision,
	"is_liquid" boolean DEFAULT false NOT NULL,
	"fetched_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jodcal"."exercises" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"activity" text NOT NULL,
	"minutes" integer NOT NULL,
	"weight_kg" double precision,
	"kcal" double precision NOT NULL,
	"custom_kcal" boolean DEFAULT false NOT NULL,
	"date" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jodcal"."foods" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"aliases" jsonb NOT NULL,
	"kcal" double precision NOT NULL,
	"carb_g" double precision NOT NULL,
	"sugar_g" double precision NOT NULL,
	"protein_g" double precision NOT NULL,
	"fat_g" double precision NOT NULL,
	"serving_label" text,
	"serving_g" double precision,
	"source_note" text NOT NULL,
	CONSTRAINT "foods_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "jodcal"."images" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jodcal"."meal_ingredients" (
	"id" text PRIMARY KEY NOT NULL,
	"meal_id" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"amount_g" double precision NOT NULL,
	"ref_amount_g" double precision NOT NULL,
	"unit" text DEFAULT 'g' NOT NULL,
	"ref_kcal" double precision NOT NULL,
	"ref_carb_g" double precision,
	"ref_sugar_g" double precision,
	"ref_protein_g" double precision,
	"ref_fat_g" double precision,
	"kcal" double precision NOT NULL,
	"carb_g" double precision,
	"sugar_g" double precision,
	"protein_g" double precision,
	"fat_g" double precision,
	"source" text NOT NULL,
	"food_id" text
);
--> statement-breakpoint
CREATE TABLE "jodcal"."meal_reminders" (
	"user_id" text NOT NULL,
	"meal_type" text NOT NULL,
	"time" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"time_zone" text NOT NULL,
	"last_sent_day" text,
	CONSTRAINT "meal_reminders_user_id_meal_type_pk" PRIMARY KEY("user_id","meal_type")
);
--> statement-breakpoint
CREATE TABLE "jodcal"."meals" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"meal_type" text NOT NULL,
	"date" text NOT NULL,
	"image_id" text,
	"kcal" double precision NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jodcal"."push_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "jodcal"."rate_limit_hits" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"ts" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jodcal"."sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jodcal"."user_foods" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"unit" text DEFAULT 'serving' NOT NULL,
	"ref_amount" double precision NOT NULL,
	"kcal" double precision NOT NULL,
	"carb_g" double precision,
	"sugar_g" double precision,
	"protein_g" double precision,
	"fat_g" double precision,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jodcal"."users" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"name" text NOT NULL,
	"sex" text,
	"age" integer,
	"height_cm" double precision,
	"goal_kcal" integer,
	"goal_carb_g" double precision,
	"goal_protein_g" double precision,
	"goal_fat_g" double precision,
	"goal_settings" jsonb,
	"created_at" bigint NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "jodcal"."weight_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"date" text NOT NULL,
	"weight_kg" double precision NOT NULL,
	"height_cm" double precision NOT NULL
);
--> statement-breakpoint
ALTER TABLE "jodcal"."ai_quota" ADD CONSTRAINT "ai_quota_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."ai_scans" ADD CONSTRAINT "ai_scans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."exercises" ADD CONSTRAINT "exercises_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."images" ADD CONSTRAINT "images_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."meal_ingredients" ADD CONSTRAINT "meal_ingredients_meal_id_meals_id_fk" FOREIGN KEY ("meal_id") REFERENCES "jodcal"."meals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."meal_reminders" ADD CONSTRAINT "meal_reminders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."meals" ADD CONSTRAINT "meals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."user_foods" ADD CONSTRAINT "user_foods_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jodcal"."weight_logs" ADD CONSTRAINT "weight_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "jodcal"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_scans_user_created" ON "jodcal"."ai_scans" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "exercises_user_date" ON "jodcal"."exercises" USING btree ("user_id","date");--> statement-breakpoint
CREATE INDEX "images_user_created" ON "jodcal"."images" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "meal_ingredients_meal" ON "jodcal"."meal_ingredients" USING btree ("meal_id");--> statement-breakpoint
CREATE INDEX "meals_user_date" ON "jodcal"."meals" USING btree ("user_id","date");--> statement-breakpoint
CREATE INDEX "push_subscriptions_user" ON "jodcal"."push_subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "rate_limit_hits_key_ts" ON "jodcal"."rate_limit_hits" USING btree ("key","ts");--> statement-breakpoint
CREATE INDEX "rate_limit_hits_ts" ON "jodcal"."rate_limit_hits" USING btree ("ts");--> statement-breakpoint
CREATE INDEX "user_foods_user" ON "jodcal"."user_foods" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "weight_logs_user_date" ON "jodcal"."weight_logs" USING btree ("user_id","date");