DROP TABLE `favorites`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_meal_ingredients` (
	`id` text PRIMARY KEY NOT NULL,
	`meal_id` text NOT NULL,
	`position` integer NOT NULL,
	`name` text NOT NULL,
	`amount_g` real NOT NULL,
	`ref_amount_g` real NOT NULL,
	`unit` text DEFAULT 'g' NOT NULL,
	`ref_kcal` real NOT NULL,
	`ref_carb_g` real,
	`ref_sugar_g` real,
	`ref_protein_g` real,
	`ref_fat_g` real,
	`kcal` real NOT NULL,
	`carb_g` real,
	`sugar_g` real,
	`protein_g` real,
	`fat_g` real,
	`source` text NOT NULL,
	`food_id` text,
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_meal_ingredients`("id", "meal_id", "position", "name", "amount_g", "ref_amount_g", "unit", "ref_kcal", "ref_carb_g", "ref_sugar_g", "ref_protein_g", "ref_fat_g", "kcal", "carb_g", "sugar_g", "protein_g", "fat_g", "source", "food_id") SELECT "id", "meal_id", "position", "name", "amount_g", "ref_amount_g", 'g', "ref_kcal", "ref_carb_g", "ref_sugar_g", "ref_protein_g", "ref_fat_g", "kcal", "carb_g", "sugar_g", "protein_g", "fat_g", "source", "food_id" FROM `meal_ingredients`;--> statement-breakpoint
DROP TABLE `meal_ingredients`;--> statement-breakpoint
ALTER TABLE `__new_meal_ingredients` RENAME TO `meal_ingredients`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `meal_ingredients_meal` ON `meal_ingredients` (`meal_id`);--> statement-breakpoint
ALTER TABLE `foods` ADD `serving_label` text;--> statement-breakpoint
ALTER TABLE `foods` ADD `serving_g` real;