CREATE TABLE `ai_scans` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`model` text NOT NULL,
	`had_dish_hint` integer NOT NULL,
	`ai_dish_name` text NOT NULL,
	`ai_ingredients` text NOT NULL,
	`ai_kcal` real NOT NULL,
	`saved_at` integer,
	`final_kcal` real,
	`dish_changed` integer,
	`kept` integer,
	`amount_changed` integer,
	`removed_names` text,
	`added_names` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_scans_user_created` ON `ai_scans` (`user_id`,`created_at`);