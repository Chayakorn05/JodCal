CREATE TABLE `rate_limit_hits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`ts` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `rate_limit_hits_key_ts` ON `rate_limit_hits` (`key`,`ts`);--> statement-breakpoint
CREATE INDEX `rate_limit_hits_ts` ON `rate_limit_hits` (`ts`);