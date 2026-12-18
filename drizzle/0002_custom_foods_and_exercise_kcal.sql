CREATE TABLE `user_foods` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`unit` text DEFAULT 'serving' NOT NULL,
	`ref_amount` real NOT NULL,
	`kcal` real NOT NULL,
	`carb_g` real,
	`sugar_g` real,
	`protein_g` real,
	`fat_g` real,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_foods_user` ON `user_foods` (`user_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`activity` text NOT NULL,
	`minutes` integer NOT NULL,
	`weight_kg` real,
	`kcal` real NOT NULL,
	`custom_kcal` integer DEFAULT false NOT NULL,
	`date` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_exercises`("id", "user_id", "activity", "minutes", "weight_kg", "kcal", "custom_kcal", "date", "created_at") SELECT "id", "user_id", "activity", "minutes", "weight_kg", "kcal", 0, "date", "created_at" FROM `exercises`;--> statement-breakpoint
DROP TABLE `exercises`;--> statement-breakpoint
ALTER TABLE `__new_exercises` RENAME TO `exercises`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `exercises_user_date` ON `exercises` (`user_id`,`date`);