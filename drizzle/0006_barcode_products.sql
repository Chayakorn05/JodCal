CREATE TABLE `barcode_products` (
	`code` text PRIMARY KEY NOT NULL,
	`found` integer NOT NULL,
	`name` text,
	`brand` text,
	`kcal` real,
	`carb_g` real,
	`sugar_g` real,
	`protein_g` real,
	`fat_g` real,
	`serving_g` real,
	`package_g` real,
	`is_liquid` integer DEFAULT false NOT NULL,
	`fetched_at` integer NOT NULL
);
